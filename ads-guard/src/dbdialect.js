// G7.1 Bước 1 để chạy Postgres bên cạnh SQLite: dịch câu SQL viết cho SQLite sang Postgres + kiểm kê chỗ chưa dịch được.
// Ứng dụng hiện gọi db.prepare(sql).run/get/all (node:sqlite, đồng bộ). Lộ trình (docs/g7-postgres-nhieu-may.md):
//  1. (bản này) Bộ dịch + báo cáo kiểm kê: biết chính xác bao nhiêu câu SQL tự dịch được, bao nhiêu phải sửa tay.
//  2. Lớp truy cập bất đồng bộ (await db.get/all/run) — chuyển dần từng module, SQLite vẫn chạy qua lớp này.
//  3. Bộ test chạy trên cả 2 (biến môi trường DB_URL=postgres://… cho CI).
// Bản tự cài (1 máy) giữ SQLite.

// Câu SQLite → { sql, notes[] } cho Postgres. notes: chỗ dịch được nhưng cần để ý / chỗ không dịch được (manual = true).
export function toPostgres(sql, { conflictKeys = null } = {}) {
  let s = String(sql);
  const notes = [];
  let manual = false;

  // Tham số "?" → $1, $2… (bỏ qua "?" trong chuỗi '…')
  let n = 0;
  s = s.replace(/'(?:[^']|'')*'|\?/g, (m) => (m === '?' ? `$${++n}` : m));

  // Kiểu cột / khoá
  s = s.replace(/\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b/gi, 'BIGSERIAL PRIMARY KEY');
  s = s.replace(/\bREAL\b/g, 'DOUBLE PRECISION');
  s = s.replace(/(\b\w+\s+)INTEGER\b(?=[^,)]*(?:,|\)|$))/g, '$1BIGINT');
  s = s.replace(/\bBLOB\b/g, 'BYTEA');

  // INSERT OR IGNORE → ON CONFLICT DO NOTHING
  if (/\bINSERT\s+OR\s+IGNORE\b/i.test(s)) {
    s = s.replace(/\bINSERT\s+OR\s+IGNORE\b/gi, 'INSERT') + ' ON CONFLICT DO NOTHING';
  }
  // INSERT OR REPLACE → ON CONFLICT (khoá) DO UPDATE SET cột = EXCLUDED.cột — cần biết khoá chính / UNIQUE của bảng
  const rep = /\bINSERT\s+OR\s+REPLACE\s+INTO\s+(\w+)\s*\(([^)]+)\)/i.exec(s);
  if (rep) {
    const table = rep[1], cols = rep[2].split(',').map((c) => c.trim());
    const keys = conflictKeys?.[table];
    s = s.replace(/\bINSERT\s+OR\s+REPLACE\b/i, 'INSERT');
    if (keys?.length) {
      const set = cols.filter((c) => !keys.includes(c)).map((c) => `${c} = EXCLUDED.${c}`).join(', ');
      s += ` ON CONFLICT (${keys.join(', ')}) ${set ? `DO UPDATE SET ${set}` : 'DO NOTHING'}`;
    } else { notes.push(`INSERT OR REPLACE vào ${table}: cần khai báo khoá (conflictKeys.${table})`); manual = true; }
  }

  // Hàm
  s = s.replace(/\bIFNULL\s*\(/gi, 'COALESCE(');
  s = s.replace(/\bGROUP_CONCAT\s*\(\s*([^,()]+?)\s*\)/gi, "STRING_AGG(($1)::text, ',')");
  s = s.replace(/\bGROUP_CONCAT\s*\(\s*([^,()]+?)\s*,\s*('(?:[^']|'')*')\s*\)/gi, 'STRING_AGG(($1)::text, $2)');
  s = s.replace(/\bsubstr\s*\(/gi, 'SUBSTR(');
  s = s.replace(/\binstr\s*\(\s*([^,()]+)\s*,\s*([^,()]+)\s*\)/gi, 'STRPOS($1, $2)');
  // LIKE của SQLite không phân biệt hoa thường với ASCII → ILIKE cho giống
  s = s.replace(/\bNOT\s+LIKE\b/gi, 'NOT ILIKE').replace(/(?<!NOT\s)\bLIKE\b/gi, 'ILIKE');
  s = s.replace(/\s+COLLATE\s+NOCASE\b/gi, () => { notes.push('COLLATE NOCASE → so sánh lower(...)'); manual = true; return ''; });

  // strftime: các mẫu hay dùng trong app (ngày giờ VN từ mili giây)
  s = s.replace(/strftime\(\s*'%Y-%m-%d'\s*,\s*\(?\s*([^()]+?)\s*\)?\s*\/\s*1000\s*,\s*'unixepoch'\s*\)/gi, "to_char(to_timestamp(($1) / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD')");
  if (/strftime\s*\(|julianday\s*\(|datetime\s*\(/i.test(s)) { notes.push('Hàm ngày giờ SQLite chưa dịch tự động'); manual = true; }

  if (/^\s*PRAGMA\b/i.test(s)) { notes.push('PRAGMA: bỏ (Postgres không có)'); return { sql: '', notes, manual: false, skip: true }; }
  if (/\bjson_extract\s*\(/i.test(s)) { notes.push('json_extract → toán tử ->> của Postgres'); manual = true; }
  return { sql: s, notes, manual };
}

// Phần lớn ứng dụng dùng .changes / .lastInsertRowid của node:sqlite → Postgres cần "RETURNING id" / rowCount
export function needsReturning(sql) { return /^\s*INSERT\b/i.test(sql) && !/\bRETURNING\b/i.test(sql); }

// Kiểm kê: quét mã nguồn tìm câu SQL trong prepare(`…`) / exec(`…`) → số câu tự dịch / cần sửa tay theo từng file
export function inventory(files) {
  const out = { statements: 0, auto: 0, manual: 0, skipped: 0, byFile: {}, reasons: {} };
  const RE = /\b(?:prepare|exec)\(\s*(`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g;
  for (const [name, src] of Object.entries(files)) {
    const f = { statements: 0, manual: 0 };
    for (const m of src.matchAll(RE)) {
      const raw = m[1].slice(1, -1);
      for (const one of raw.split(/;\s*(?=\S)/).filter((x) => /\b(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|PRAGMA|WITH)\b/i.test(x))) {
        const r = toPostgres(one.replace(/\$\{[^}]*\}/g, '0'));
        out.statements++; f.statements++;
        if (r.skip) { out.skipped++; continue; }
        if (r.manual) { out.manual++; f.manual++; for (const n of r.notes) out.reasons[n.replace(/ vào \w+.*$/, '')] = (out.reasons[n.replace(/ vào \w+.*$/, '')] || 0) + 1; }
        else out.auto++;
      }
    }
    if (f.statements) out.byFile[name] = f;
  }
  return out;
}
