with columns_fp as (
  select 'columns'::text as kind,
         count(*)::bigint as item_count,
         md5(coalesce(string_agg(
           jsonb_build_array(
             c.relname,
             a.attnum,
             a.attname,
             format_type(a.atttypid, a.atttypmod),
             a.attnotnull,
             pg_get_expr(d.adbin, d.adrelid),
             a.attidentity,
             a.attgenerated
           )::text,
           E'\n' order by c.relname, a.attnum
         ), '')) as fingerprint
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where n.nspname = 'public'
     and c.relkind in ('r', 'p')
), constraints_fp as (
  select 'constraints',
         count(*)::bigint,
         md5(coalesce(string_agg(
           jsonb_build_array(c.relname, x.conname, x.contype, pg_get_constraintdef(x.oid, true))::text,
           E'\n' order by c.relname, x.conname
         ), ''))
    from pg_constraint x
    join pg_class c on c.oid = x.conrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
), indexes_fp as (
  select 'indexes',
         count(*)::bigint,
         md5(coalesce(string_agg(
           jsonb_build_array(t.relname, i.relname, pg_get_indexdef(x.indexrelid))::text,
           E'\n' order by t.relname, i.relname
         ), ''))
    from pg_index x
    join pg_class t on t.oid = x.indrelid
    join pg_namespace n on n.oid = t.relnamespace
    join pg_class i on i.oid = x.indexrelid
   where n.nspname = 'public'
), functions_fp as (
  select 'functions',
         count(*)::bigint,
         md5(coalesce(string_agg(
           jsonb_build_array(p.oid::regprocedure::text, pg_get_functiondef(p.oid))::text,
           E'\n' order by p.oid::regprocedure::text
         ), ''))
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
), access_fp as (
  select 'access',
         count(*)::bigint,
         md5(coalesce(string_agg(item, E'\n' order by item), ''))
    from (
      select jsonb_build_array(
               'relation',
               c.relkind,
               c.relname,
               pg_get_userbyid(c.relowner),
               coalesce(c.relacl::text, '')
             )::text as item
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
      union all
      select jsonb_build_array(
               'function',
               p.oid::regprocedure::text,
               pg_get_userbyid(p.proowner),
               coalesce(p.proacl::text, '')
             )::text
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
      union all
      select jsonb_build_array(
               'schema',
               n.nspname,
               pg_get_userbyid(n.nspowner),
               coalesce(n.nspacl::text, '')
             )::text
        from pg_namespace n
       where n.nspname = 'public'
    ) access_items
)
select * from columns_fp
union all select * from constraints_fp
union all select * from indexes_fp
union all select * from functions_fp
union all select * from access_fp
order by kind;
