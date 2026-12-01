-- Box label sheets by category (Kathy, 11/29/26; Lucas, 11/30/26).
--
-- Kathy files the printed box labels by category in hanging folders, and the
-- sheets go on clipboards at Mohawk. "Print all" now starts each category on
-- a new Avery 5963 sheet, the rest of its last sheet left blank.
--
-- These categories are only for the label sheets. products.group_name stays
-- as it is: it groups the order form, Setup, prices and the P&L, and the lamb
-- count checks it ("Legs"). Kathy's categories regroup things (Racks with
-- Loins, Stew Meat out of Shoulders, Ground apart from Trim).
--
-- label_categories: the categories, in print order (sort). One is the default
-- (Misc): a product with no category prints there.
-- products.label_category_id / label_sort: a product's category and its place
-- in it (blank: after the placed ones, by the product order).
-- Admins only change these (Setup > Box label sheets).
-- Undo: supabase/rollback/20261202000100_revert.sql

create table public.label_categories (
  id text primary key default gen_random_uuid()::text,
  name text not null check (btrim(name) <> ''),
  sort int not null default 0,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index label_categories_name on public.label_categories (lower(btrim(name)));
-- Exactly one place for products with no category.
create unique index label_categories_one_default on public.label_categories (is_default) where is_default;

alter table public.label_categories enable row level security;
-- Read by everyone who can read products (staff, and the packing role for Packing and the labels).
create policy "label_categories: read" on public.label_categories for select to authenticated
  using ((select public.is_staff()) or (select public.app_role()) = 'packing');
create policy "label_categories: admin" on public.label_categories for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.label_categories from anon;
grant select, insert, update, delete on public.label_categories to authenticated, service_role;

create trigger label_categories_updated before update on public.label_categories
  for each row execute function public.set_updated_at();
create trigger label_categories_audit after insert or update or delete on public.label_categories
  for each row execute function public.audit_row();

-- The only link between products and label_categories.
alter table public.products
  add column label_category_id text references public.label_categories (id) on delete set null,
  add column label_sort int;
create index products_label_category on public.products (label_category_id);

-- Office staff may edit products, but only an admin moves a product between
-- label categories (Lucas, 11/30/26). Migrations and the service role (no
-- signed-in user) are not stopped.
create or replace function public.products_label_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.label_category_id is not null or new.label_sort is not null then
      raise exception 'Only an admin can set a product''s label category.' using errcode = '42501';
    end if;
  elsif new.label_category_id is distinct from old.label_category_id or new.label_sort is distinct from old.label_sort then
    raise exception 'Only an admin can change a product''s label category.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.products_label_guard() from public, anon, authenticated;

create trigger products_label_guard before insert or update of label_category_id, label_sort on public.products
  for each row execute function public.products_label_guard();

-- Kathy's categories, in print order.
insert into public.label_categories (id, name, sort, is_default) values
  ('legs', 'Legs', 1, false),
  ('shoulders', 'Shoulders', 2, false),
  ('loins', 'Loins', 3, false),
  ('shanks', 'Shanks', 4, false),
  ('trim', 'Trim', 5, false),
  ('misc', 'Misc', 6, true);

-- Products no longer offered: by their order-form group, so an old product
-- that turns up on an order still lands somewhere sensible.
update public.products set label_category_id = case group_name
    when 'Legs' then 'legs'
    when 'Shoulders' then 'shoulders'
    when 'Racks' then 'loins'
    when 'Loins' then 'loins'
    when 'Loins and chops' then 'loins'
    when 'Shanks' then 'shanks'
    else 'misc'
  end
  where label_category_id is null;
update public.products set label_category_id = 'trim' where id = 'letrim';

-- Products offered now, with Kathy's order within each category. AO Legs are
-- the H-out legs, last. Chops go with Loins (Lucas, 11/30/26). Misc follows
-- Kathy's list: ground lamb, stew meat, whole lambs, organ meats, then the rest.
-- Boneless Sirloin, Tenderloin and Organ Grind wait in Misc for Kathy.
with place (id, cat, n) as (values
  ('cp-bi-legs', 'legs', 10),
  ('cp-bls-legs', 'legs', 20),
  ('60bab032-3ad4-4aa9-8b26-2fabcae7634f', 'legs', 30),          -- AO Legs
  ('cp-bls-shoulder', 'shoulders', 10),
  ('ec6d92db-b330-40ed-95ad-20f06bb9abf9', 'shoulders', 20),     -- BI Shoulder
  ('200e6f61-72e7-47db-b012-48c7a09efc90', 'loins', 10),         -- Whole Loin
  ('cp-boneless-loins', 'loins', 20),
  ('cp-short-loin', 'loins', 30),
  ('cp-chops', 'loins', 40),
  ('cp-thick-chops', 'loins', 50),
  ('cp-labeled-chops', 'loins', 60),
  ('cp-french-rack', 'loins', 70),
  ('cp-cap-on-rack', 'loins', 80),
  ('cp-chop-ready-rack', 'loins', 90),
  ('cp-front-shanks', 'shanks', 10),
  ('cp-hind-shanks', 'shanks', 20),
  ('cp-labeled-hind-shanks', 'shanks', 30),
  ('d090766f-1126-49a9-be72-c6ad0b8b36d3', 'shanks', 40),        -- Mixed Shanks
  ('cp-le-trim', 'trim', 10),
  ('cp-trim-5', 'trim', 20),
  ('cp-trim-6', 'trim', 30),
  ('cp-trim-10', 'trim', 40),
  ('cp-ground-1', 'misc', 10),
  ('cp-ground-5', 'misc', 20),
  ('cp-stew-meat', 'misc', 30),
  ('cp-whole-lamb', 'misc', 40),
  ('cp-carcass-lamb', 'misc', 50),
  ('cp-custom-cut-lamb', 'misc', 60),
  ('cp-heart', 'misc', 70),
  ('cp-liver', 'misc', 80),
  ('cp-kidney', 'misc', 90),
  ('cp-denver-ribs', 'misc', 100),
  ('cp-necks', 'misc', 110),
  ('cp-bones', 'misc', 120),
  ('cp-pet', 'misc', 130),
  ('b5bbc115-fd31-4dc8-8250-e7451ab3257c', 'misc', 140),         -- Tongue
  ('6f08df7c-784a-4e9b-8e63-ce7e2c674497', 'misc', 150),         -- Pepper Sticks
  ('0e143437-77db-403e-97ae-8b2ae3ce8d9f', 'misc', 160),         -- Jalapeno Honey Pepper Sticks
  ('63ac1711-d20c-4ffe-8947-00afedc60b3b', 'misc', 170),         -- Lamb Breast
  ('335f0ae7-311e-4859-8a37-d95b942f1aa3', 'misc', 180),         -- Boneless Sirloin (ask Kathy)
  ('1ed2606a-3bb2-423b-94c1-56b7fa3e1d56', 'misc', 190),         -- Tenderloin (ask Kathy)
  ('fe6ef79a-386c-444d-a479-3a71b304a64f', 'misc', 200)          -- Organ Grind (ask Kathy)
)
update public.products p set label_category_id = place.cat, label_sort = place.n
  from place where p.id = place.id;

-- Setup and the Box Label Report reload when the categories change on another device.
alter publication supabase_realtime add table public.label_categories;
