-- - compound index buat dukung users_by_project + users_by_project_slim. - \\
-- - hot query: WHERE project_id = $1 ORDER BY last_seen_at DESC NULLS LAST + LIMIT/OFFSET. - \\
-- - tanpa ini tiap chunked .range() force-sort 14k row dari nol = ~500ms × 14 chunk = 4-7s. - \\
-- - dengan compound (project_id, last_seen_at DESC NULLS LAST) postgres jalan index-only scan, - \\
-- - read-ordered + LIMIT short-circuit di tiap chunk → sub-100ms. - \\
-- - additive, gak destructive. aman apply kapan aja, gak butuh production guard. - \\
-- - jalanin lewat psql / supabase SQL editor. bukan otomatik. - \\

create index if not exists idx_users_project_last_seen
  on public.users (project_id, last_seen_at desc nulls last);
