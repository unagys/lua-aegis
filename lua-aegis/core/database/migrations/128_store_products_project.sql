-- - 128 — storefront tiers point at a PROJECT, not a single script. additive: project_id is added    - \\
-- - nullable, backfilled from each row's current script, then enforced. script_id becomes nullable    - \\
-- - and stays as an optional pin — null means "mint against the project's first script", the same     - \\
-- - fallback the ad-reward issuer already uses. run AFTER `npm run db:backup`.                        - \\
alter table public.store_products
  add column if not exists project_id uuid references public.projects(id) on delete cascade;

-- - backfill: every existing tier already carries a script, and a script always belongs to a project. - \\
update public.store_products p
   set project_id = s.project_id
  from public.scripts s
 where s.id = p.script_id
   and p.project_id is null;

-- - the pin is now optional; checkout resolves the script from the project when it is null. - \\
alter table public.store_products
  alter column script_id drop not null;

-- - only enforce once the backfill above has actually landed, so a partially migrated table cannot - \\
-- - hard-fail the statement. rows without a project would be unsellable anyway.                     - \\
do $$
begin
  if not exists (select 1 from public.store_products where project_id is null) then
    alter table public.store_products alter column project_id set not null;
  end if;
end $$;

create index if not exists store_products_project_idx
  on public.store_products (project_id);
