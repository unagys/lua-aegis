select c.relname as table_name,
       count(*)::integer as column_count,
       md5(string_agg(
         jsonb_build_array(
           a.attnum,
           a.attname,
           format_type(a.atttypid, a.atttypmod),
           a.attnotnull,
           pg_get_expr(d.adbin, d.adrelid),
           a.attidentity,
           a.attgenerated
         )::text,
         E'\n' order by a.attnum
       )) as fingerprint
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
 where n.nspname = 'public'
   and c.relkind in ('r', 'p')
 group by c.relname
 order by c.relname;
