begin;

create function private.eva_credit_expiry_date(value text)
returns date language plpgsql immutable strict set search_path='' as $$
declare parts text[];
begin
  if btrim(value) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return btrim(value)::date; end if;
  parts := regexp_match(btrim(value),'^(0?[1-9]|1[0-2])/([0-9]{2}|[0-9]{4})$');
  if parts is null then return null; end if;
  return make_date(parts[2]::int + case when length(parts[2])=2 then 2000 else 0 end,parts[1]::int,1);
exception when datetime_field_overflow or invalid_datetime_format then return null;
end
$$;

create function public.eva_credit_monthly_product_metadata(target_company uuid, target_month date,
  products jsonb, excluded_draft uuid default null)
returns table(category text, product_name text, expiry date, lot text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not coalesce(private.can_manage_credit_products(target_company),false) then
    raise exception using errcode='42501', message='Sin acceso a Créditos y Retornos.';
  end if;
  if target_month is null or extract(day from target_month)<>1
      or jsonb_typeof(products) is distinct from 'array' or jsonb_array_length(products)>250
      or octet_length(products::text)>100000 then
    raise exception 'Consulta de productos inválida.';
  end if;
  return query
  with requested as materialized (
    select distinct p.category,p.product_name,private.eva_midway_product_name_key(p.product_name) as name_key
    from jsonb_to_recordset(products) p(category text,product_name text)
    where p.category in ('PH','GNA','Mix') and nullif(btrim(p.product_name),'') is not null
  ), draft_values as materialized (
    select d.id::text||':'||coalesce(entry->>'id','') as source_key,d.updated_at,
      private.eva_midway_product_name_key(coalesce(nullif(d.details#>>array['products',upper(btrim(entry->>'code')),'display_name'],''),
        entry->>'description')) as name_key,
      private.eva_credit_expiry_date(entry->>'expiry') as expiry,
      nullif(btrim(entry->>'lot'),'') as lot
    from public.credit_drafts d
    cross join lateral jsonb_array_elements(case when jsonb_typeof(d.details->'entries')='array'
       then d.details->'entries' else '[]'::jsonb end) as lines(entry)
    where d.company_id=target_company and d.id is distinct from excluded_draft
      and d.credit_date>=target_month and d.credit_date<target_month+interval '1 month'
  ), report_values as materialized (
    select r->>'category' as category,r->>'key' as source_key,
      private.eva_midway_product_name_key(case when r->>'category'='PH' then r#>>'{cells,7}' else r#>>'{cells,1}' end) as name_key,
      private.eva_credit_expiry_date(case when r->>'category'='PH' then r#>>'{cells,8}' else r#>>'{cells,5}' end) as expiry,
      nullif(btrim(r#>>'{cells,4}'),'') as lot,
      case when left(r->>'key',8)='general-' then private.eva_credit_expiry_date(r#>>'{netsuite,credit_date}')
        when r->>'category'='PH' then private.eva_credit_expiry_date(r#>>'{cells,1}') end as credit_day
    from jsonb_array_elements(public.credit_month_report(target_company,target_month)->'rows') as rows(r)
    where excluded_draft is null or split_part(r->>'key',':',1)<>excluded_draft::text
  )
  select p.category,p.product_name,best.expiry,case when p.category='PH' then null else best.lot end
  from requested p
  cross join lateral (
    select candidates.expiry,candidates.lot
    from (
      select d.expiry,d.lot,d.updated_at as recency,d.source_key,1 as priority
      from draft_values d where d.name_key=p.name_key
      union all
      select r.expiry,r.lot,r.credit_day::timestamptz,r.source_key,0
      from report_values r where r.name_key=p.name_key and r.category=p.category
    ) candidates
    where p.name_key<>'' and (candidates.expiry is not null or (p.category<>'PH' and candidates.lot is not null))
    order by (candidates.expiry is not null and (p.category='PH' or candidates.lot is not null)) desc,
      candidates.priority desc,candidates.recency desc nulls last,candidates.source_key desc
    limit 1
  ) best;
end
$$;
revoke all on function private.eva_credit_expiry_date(text),
  public.eva_credit_monthly_product_metadata(uuid,date,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.eva_credit_monthly_product_metadata(uuid,date,jsonb,uuid) to authenticated;

with source as (
  select * from jsonb_to_recordset($catalog$
[
 {
  "upc": "818821000747",
  "code": "08-2001",
  "description": "IE Avena Roll On Deodorante 2.5oz",
  "price": 2.74,
  "category": "Mix"
 },
 {
  "upc": "818821000754",
  "code": "08-1932",
  "description": "IE Desodorante MIlk Roll On 2.5oz",
  "price": 2.74,
  "category": "Mix"
 },
 {
  "upc": "818821001522",
  "code": "08-0104",
  "description": "IE Avena Fresh Roll Deodorant 2.5oz",
  "price": 2.74,
  "category": "Mix"
 },
 {
  "upc": "878971000042",
  "code": "10-2002",
  "description": "Gel Moco Gorilla 270g Amarillo Tarro",
  "price": 2.57,
  "category": "Mix"
 },
 {
  "upc": "878971000059",
  "code": "10-2003",
  "description": "Gel Moco Gorilla 270g Rojo Tarro",
  "price": 2.57,
  "category": "Mix"
 },
 {
  "upc": "878971000004",
  "code": "10-2005",
  "description": "Gel Moco Gorilla 340g Amarillo",
  "price": 2.96,
  "category": "Mix"
 },
 {
  "upc": "878971000011",
  "code": "10-2006",
  "description": "Gel Moco Gorilla 340g Rojo",
  "price": 2.86,
  "category": "Mix"
 },
 {
  "upc": "878971000028",
  "code": "10-2007",
  "description": "Gel Moco Gorilla 340g Verde",
  "price": 2.96,
  "category": "Mix"
 },
 {
  "upc": "878971001490",
  "code": "10-1976",
  "description": "Gel Moco de Gorilla Gamer Squizz 340g Azul",
  "price": 2.96,
  "category": "Mix"
 },
 {
  "upc": "878971001483",
  "code": "10-1983",
  "description": "Gel Moco de Gorila 270g Gamer Tarro",
  "price": 2.38,
  "category": "Mix"
 },
 {
  "upc": "70066116052",
  "code": "11-2001",
  "description": "Brill. 3 Flores Sol. 99g 3.25oz",
  "price": 4.31,
  "category": "Mix"
 },
 {
  "upc": "48201018806",
  "code": "12-2002",
  "description": "Cabellina Sh Aguacate 32 oz",
  "price": 8.29,
  "category": "Mix"
 },
 {
  "upc": "48201018844",
  "code": "12-2003",
  "description": "Cabellina Sh Caballo 32 oz.",
  "price": 8.29,
  "category": "Mix"
 },
 {
  "upc": "48201018929",
  "code": "12-2004",
  "description": "Cabellina Sh Chile-Romero 32oz",
  "price": 8.29,
  "category": "Mix"
 },
 {
  "upc": "48201017403",
  "code": "12-2005",
  "description": "Cabellina Sh Placenta 32oz",
  "price": 8.29,
  "category": "Mix"
 },
 {
  "upc": "352688195739",
  "code": "12-1942",
  "description": "Lemisol Plus 440 ml.",
  "price": 8.21,
  "category": "Mix"
 },
 {
  "upc": "48201014204",
  "code": "12-1943",
  "description": "Mata Piojo Sh 59.ml.",
  "price": 7.02,
  "category": "Mix"
 },
 {
  "upc": "650240028137",
  "code": "12-1981",
  "description": "GNA Tio Nacho Sh 415ml JR (Cafe)",
  "price": 6.99,
  "category": "GNA"
 },
 {
  "upc": "91037302366",
  "code": "12-0119",
  "description": "Cre-C Max Sh 250ml 8.46oz",
  "price": 8.2,
  "category": "Mix"
 },
 {
  "upc": "650240028168",
  "code": "12-0130",
  "description": "GNA Tio Nacho Sh 415ml Herbal",
  "price": 6.99,
  "category": "GNA"
 },
 {
  "upc": "650066000508",
  "code": "12-0165",
  "description": "GNA Medicasp Sh 6oz",
  "price": 7.05,
  "category": "GNA"
 },
 {
  "upc": "650240054563",
  "code": "12-0342",
  "description": "GNA Tio Nacho Sh 415ml Aloe Vera",
  "price": 8.04,
  "category": "GNA"
 },
 {
  "upc": "650240051302",
  "code": "12-0343",
  "description": "GNA Tio Nacho Sh 415ml Aceite de coco",
  "price": 8.04,
  "category": "GNA"
 },
 {
  "upc": "650240064098",
  "code": "12-0376",
  "description": "Tio Nacho Purifying Shampoo 14FO",
  "price": 8.38,
  "category": "Mix"
 },
 {
  "upc": "650240019319",
  "code": "12-0378",
  "description": "Tio Nacho volume FILLER Shampoo",
  "price": 8.95,
  "category": "Mix"
 },
 {
  "upc": "48201018943",
  "code": "13-0001",
  "description": "Cabellina Acond Chile-Romero 32 oz",
  "price": 8.29,
  "category": "Mix"
 },
 {
  "upc": "48201018868",
  "code": "13-0002",
  "description": "Cabellina Acond. Caballo 32oz",
  "price": 8.29,
  "category": "Mix"
 },
 {
  "upc": "602102000157",
  "code": "15-0037",
  "description": "Heno de Pravia Jabon 12 X 125g",
  "price": 17,
  "category": "Mix"
 },
 {
  "upc": "650240066108",
  "code": "15-0078",
  "description": "GNA Asepxia Jabon Neutro 100gr",
  "price": 3.73,
  "category": "GNA"
 },
 {
  "upc": "650240018282",
  "code": "15-0079",
  "description": "GNA Asepxia Jabon Humectante 100gr Moisturizing",
  "price": 3.73,
  "category": "GNA"
 },
 {
  "upc": "650240018275",
  "code": "15-0080",
  "description": "GNA Asepxia Jabon Exfoliante 100gr Scrub",
  "price": 3.73,
  "category": "GNA"
 },
 {
  "upc": "650240018251",
  "code": "15-0148",
  "description": "GNA Asepxia Soap Charcoal Purifying Effect 4oz",
  "price": 5.11,
  "category": "GNA"
 },
 {
  "upc": "650240019234",
  "code": "15-0157",
  "description": "Asepxia Soap Cleanser Bicarbonato de sodio",
  "price": 5.11,
  "category": "Mix"
 },
 {
  "upc": "650240028106",
  "code": "16-0001",
  "description": "GNA Cicatricure Cream 2.1oz 60gr",
  "price": 20.52,
  "category": "GNA"
 },
 {
  "upc": "818821000457",
  "code": "16-0039",
  "description": "IE Avena 200ml Hand&Body 6.8oz",
  "price": 3.51,
  "category": "Mix"
 },
 {
  "upc": "818821001331",
  "code": "16-0042",
  "description": "IE Avena Aloe Vera Cream 6.7oz",
  "price": 4.09,
  "category": "Mix"
 },
 {
  "upc": "818821001362",
  "code": "16-0044",
  "description": "IE Avena Colageno Cream 6.7oz",
  "price": 4.09,
  "category": "Mix"
 },
 {
  "upc": "818821001560",
  "code": "16-0054",
  "description": "IE Avena Radiant Cream 6.7oz Brightening",
  "price": 4.09,
  "category": "Mix"
 },
 {
  "upc": "859581006532",
  "code": "16-0055",
  "description": "Dove Beauty cream Pink 2.53",
  "price": 1.26,
  "category": "Mix"
 },
 {
  "upc": "859581006549",
  "code": "16-0056",
  "description": "Dove Nourishing Body Cream Blue 2.53oz",
  "price": 1.26,
  "category": "Mix"
 },
 {
  "upc": "650240066696",
  "code": "16-0067",
  "description": "GNA Teatrical 7 Oz Anti-wrinkle",
  "price": 8.98,
  "category": "GNA"
 },
 {
  "upc": "818821001317",
  "code": "16-0072",
  "description": "Inst. Esp. Avena gel Bano 750ml",
  "price": 3.18,
  "category": "Mix"
 },
 {
  "upc": "818821001546",
  "code": "16-0073",
  "description": "Inst. Esp. Avena Active Roll 2.5oz",
  "price": 2.59,
  "category": "Mix"
 },
 {
  "upc": "818821001508",
  "code": "16-0074",
  "description": "Inst. Esp. Avena Arnica 6.8oz/200ml",
  "price": 4.14,
  "category": "Mix"
 },
 {
  "upc": "818821001539",
  "code": "16-0076",
  "description": "Inst. Esp. Avena Suave Sin Aluminio Roll On",
  "price": 2.59,
  "category": "Mix"
 },
 {
  "upc": "650240066689",
  "code": "16-0077",
  "description": "GNA Teatrical Moisturizing 7 Oz",
  "price": 7.2,
  "category": "GNA"
 },
 {
  "upc": "818821001225",
  "code": "17-0001",
  "description": "Aloe Vera Hand Body Lotion 500ml",
  "price": 5.06,
  "category": "Mix"
 },
 {
  "upc": "818821000440",
  "code": "17-0002",
  "description": "Avena Hand Body Lotion 17 oz",
  "price": 5.33,
  "category": "Mix"
 },
 {
  "upc": "650066000683",
  "code": "17-0037",
  "description": "GNA Goicochea DiabetTX 13.5oz",
  "price": 11.49,
  "category": "GNA"
 },
 {
  "upc": "818821001300",
  "code": "17-0039",
  "description": "",
  "price": 5.33,
  "category": "Mix"
 },
 {
  "upc": "818821001386",
  "code": "17-0040",
  "description": "Avena Hand BL ARNICA 17oz",
  "price": 5.33,
  "category": "Mix"
 },
 {
  "upc": "818821001553",
  "code": "17-0057",
  "description": "Avena Radiante lotion 17oz Brightening",
  "price": 5.33,
  "category": "Mix"
 },
 {
  "upc": "650066001703",
  "code": "17-0065",
  "description": "GNA Goicochea Arnica 13.5oz 400ml",
  "price": 8.65,
  "category": "GNA"
 },
 {
  "upc": "650240057052",
  "code": "17-0069",
  "description": "GNA Goicoechea Coconut Oil & Prickly Pear 13.5 Oz",
  "price": 8.65,
  "category": "GNA"
 },
 {
  "upc": "650066001727",
  "code": "17-0070",
  "description": "GNA Goicoechea Skin Firming Lotion 13.5 Oz",
  "price": 8.65,
  "category": "GNA"
 },
 {
  "upc": "650240028090",
  "code": "18-0037",
  "description": "GNA Cicatricure Gel - Scar 1oz",
  "price": 15.05,
  "category": "GNA"
 },
 {
  "upc": "897666001201",
  "code": "18-0040",
  "description": "Colageina 10 100gr",
  "price": 10.93,
  "category": "Mix"
 },
 {
  "upc": "354312000020",
  "code": "19-0006",
  "description": "Derman Crema 25g .88oz",
  "price": 1.71,
  "category": "Mix"
 },
 {
  "upc": "354312000006",
  "code": "19-0007",
  "description": "Derman Crema 50g 1.76oz",
  "price": 2.65,
  "category": "Mix"
 },
 {
  "upc": "650066000485",
  "code": "19-0048",
  "description": "GNA Silka Athlete's Foot 1oz",
  "price": 18.59,
  "category": "GNA"
 },
 {
  "upc": "354312425038",
  "code": "19-0058",
  "description": "Derman foot powder spray 4.6 OZ.",
  "price": 5.1,
  "category": "Mix"
 },
 {
  "upc": "650067000460",
  "code": "19-0060",
  "description": "Geno Silka Talco Desodorante 6oz/170g",
  "price": 7.3,
  "category": "Mix"
 },
 {
  "upc": "759684510908",
  "code": "21-0023",
  "description": "Jaloma Aceite Recino 4oz.",
  "price": 1.55,
  "category": "Mix"
 },
 {
  "upc": "759684471209",
  "code": "22-0029",
  "description": "Jaloma Vendas Elasticas 15 cm. x 12 Units",
  "price": 12.51,
  "category": "Mix"
 },
 {
  "upc": "759684512452",
  "code": "22-0031",
  "description": "Jaloma Vendas Elasticas 30 cm.",
  "price": 2.87,
  "category": "Mix"
 },
 {
  "upc": "759684512551",
  "code": "22-0040",
  "description": "Jaloma Vendas 5cm / 12ct",
  "price": 7.65,
  "category": "Mix"
 },
 {
  "upc": "759684512308",
  "code": "22-0041",
  "description": "Jaloma Vendas 10cm x 12ct",
  "price": 12.25,
  "category": "Mix"
 },
 {
  "upc": "364613045620",
  "code": "24-0008",
  "description": "Sal Uvas Picot 24 Doc.",
  "price": 57.22,
  "category": "Mix"
 },
 {
  "upc": "818951000334",
  "code": "24-0023",
  "description": "Prunelax x24",
  "price": 4.7,
  "category": "Mix"
 },
 {
  "upc": "818951000501",
  "code": "24-0024",
  "description": "Prunelax Kids 120ml",
  "price": 5.75,
  "category": "Mix"
 },
 {
  "upc": "818951000457",
  "code": "24-0052",
  "description": "Prunelax Maximun Relief x24tabs",
  "price": 6,
  "category": "Mix"
 },
 {
  "upc": "7501065606068",
  "code": "26-0024",
  "description": "GNA La Campana Grande 2.6oz/12",
  "price": 22.48,
  "category": "GNA"
 },
 {
  "upc": "842646028136",
  "code": "26-0025",
  "description": "GNA La Campana Mediana 1.2oz. x20pz",
  "price": 21.24,
  "category": "GNA"
 },
 {
  "upc": "348875000016",
  "code": "26-0043",
  "description": "Vitacilina 14g.",
  "price": 2.35,
  "category": "Mix"
 },
 {
  "upc": "348875000009",
  "code": "26-0044",
  "description": "Vitacilina 28g.",
  "price": 3.64,
  "category": "Mix"
 },
 {
  "upc": "354312000013",
  "code": "26-0045",
  "description": "Vitacilina p/Bebe 50g.",
  "price": 2.87,
  "category": "Mix"
 },
 {
  "upc": "184125000906",
  "code": "26-0046",
  "description": "Cuadriderma CremaTopica 28.35g",
  "price": 13.47,
  "category": "Mix"
 },
 {
  "upc": "650066000164",
  "code": "26-0075",
  "description": "GNA Dragon Cream 2oz",
  "price": 6.53,
  "category": "GNA"
 },
 {
  "upc": "650066000423",
  "code": "26-0078",
  "description": "GNA Nikzon Hemorrhoidal Cream 0.9oz",
  "price": 7.94,
  "category": "GNA"
 },
 {
  "upc": "650067000422",
  "code": "26-0088",
  "description": "GNA Dragon Cream with Lidocaine 2.7oz",
  "price": 7.6,
  "category": "GNA"
 },
 {
  "upc": "70066116045",
  "code": "30-0023",
  "description": "3 Flores Brillantina Liq.",
  "price": 4.1,
  "category": "Mix"
 },
 {
  "upc": "650066000478",
  "code": "33-0032",
  "description": "GNA Lagicam Vaginal 25gr",
  "price": 18.9,
  "category": "GNA"
 },
 {
  "upc": "759684514708",
  "code": "33-0043",
  "description": "Jaloma Cotton Swabs x200",
  "price": 1.05,
  "category": "Mix"
 },
 {
  "upc": "650240018305",
  "code": "33-0060",
  "description": "Cicatricure eye CRM Blur&Filler .05oz",
  "price": 18.74,
  "category": "Mix"
 },
 {
  "upc": "184125000432",
  "code": "34-0001",
  "description": "Ampitrexyl Natural x 30caps 500mg",
  "price": 9.89,
  "category": "Mix"
 },
 {
  "upc": "301870977011",
  "code": "34-0003",
  "description": "Bedoyecta 30 Caps Adult",
  "price": 13.44,
  "category": "Mix"
 },
 {
  "upc": "301870993059",
  "code": "34-0004",
  "description": "Bedoyecta 30 Caps Adult",
  "price": 9.6,
  "category": "Mix"
 },
 {
  "upc": "714706100109",
  "code": "36-0013",
  "description": "Broncolin Jarabe 11.4oz",
  "price": 6.89,
  "category": "Mix"
 },
 {
  "upc": "714706200700",
  "code": "36-0014",
  "description": "Broncolin Jarabe Propolis 11.4 oz",
  "price": 8.46,
  "category": "Mix"
 },
 {
  "upc": "645981000214",
  "code": "36-0064",
  "description": "XL3 Cold Medicine 1x20 Tab.",
  "price": 3.55,
  "category": "Mix"
 },
 {
  "upc": "645981000252",
  "code": "36-0065",
  "description": "XL3 Cold Medicine Extra Azul x 12",
  "price": 4.1,
  "category": "Mix"
 },
 {
  "upc": "765446120063",
  "code": "36-0068",
  "description": "Zorritone 118 ml.",
  "price": 3.08,
  "category": "Mix"
 },
 {
  "upc": "650066000126",
  "code": "36-0106",
  "description": "GNA Tukol 4oz Extra Strength",
  "price": 8.67,
  "category": "GNA"
 },
 {
  "upc": "650066000430",
  "code": "36-0107",
  "description": "GNA Tukol 4oz X Pecto Natural Honey",
  "price": 8.67,
  "category": "GNA"
 },
 {
  "upc": "650066000539",
  "code": "36-0108",
  "description": "GNA Tukol 4oz Childrens Grape",
  "price": 8.67,
  "category": "GNA"
 },
 {
  "upc": "650066001581",
  "code": "36-0127",
  "description": "GNA Tukol 4oz Children Berry Cold & Fever",
  "price": 8.5,
  "category": "GNA"
 },
 {
  "upc": "650067000194",
  "code": "36-0132",
  "description": "GNA Tukol MAX Cold Throat & Cough 6oz",
  "price": 11.65,
  "category": "GNA"
 },
 {
  "upc": "650067000255",
  "code": "36-0133",
  "description": "GNA Tukol MAX Congestion & Cough 6oz",
  "price": 11.65,
  "category": "GNA"
 },
 {
  "upc": "650240051241",
  "code": "36-0173",
  "description": "GNA Tukol 4oz Miel noche Cold & Flu MultiSymptom",
  "price": 8.67,
  "category": "GNA"
 },
 {
  "upc": "650240051258",
  "code": "36-0177",
  "description": "GNA Tukol 4oz HoneyChildren Tos y Congestion",
  "price": 8.67,
  "category": "GNA"
 },
 {
  "upc": "650240051265",
  "code": "36-0178",
  "description": "GNA Tukol 4oz Honey Dia Multisintomas Cold&flu",
  "price": 8.67,
  "category": "GNA"
 },
 {
  "upc": "645981000283",
  "code": "36-0196",
  "description": "Xl3 Day Time Liquido 12oz",
  "price": 7.15,
  "category": "Mix"
 },
 {
  "upc": "645981000290",
  "code": "36-0197",
  "description": "Xl3 Night Time Liquido 12 oz",
  "price": 7.15,
  "category": "Mix"
 },
 {
  "upc": "645981000276",
  "code": "36-0198",
  "description": "Xl3 Xpect mucus relief 20 tabletas",
  "price": 5.2,
  "category": "Mix"
 },
 {
  "upc": "650066000065",
  "code": "37-0082",
  "description": "GNA Bio Electro Day 24 caps",
  "price": 4.5,
  "category": "GNA"
 },
 {
  "upc": "650240059131",
  "code": "37-0132",
  "description": "GNA Tukol Max Action Sinus Spray Nasal 05oz",
  "price": 6.33,
  "category": "GNA"
 },
 {
  "upc": "840136400011",
  "code": "37-0146",
  "description": "Cicloferon fuego labial 4g",
  "price": 5.75,
  "category": "Mix"
 },
 {
  "upc": "878971000127",
  "code": "10-1949",
  "description": "Gel Moco Gorilla 340g Sport",
  "price": 1.4,
  "category": "Mix"
 },
 {
  "upc": "878971000110",
  "code": "10-1948",
  "description": "Gel Moco Gorilla 270g Sport Tarro",
  "price": 1.21,
  "category": "Mix"
 },
 {
  "upc": "650240058189",
  "code": "36-0176",
  "description": "GNA Tukol Max Action Sinus 6oz",
  "price": 12.31,
  "category": "GNA"
 },
 {
  "upc": "645981000269",
  "code": "37-0147",
  "description": "XL3 Allergy 10 tabletas",
  "price": 2.85,
  "category": "Mix"
 },
 {
  "upc": "650240058196",
  "code": "37-0131",
  "description": "GNA Tukol Max Action Sinus Tabletasx20",
  "price": 5.18,
  "category": "GNA"
 }
]
$catalog$::jsonb) as items(upc text,description text,price numeric,category text)
)
update public.credit_midway_products m
set description=coalesce(nullif(btrim(s.description),''),m.description),price=s.price
from source s,public.companies c
where c.id=m.company_id and c.netsuite_account='5616726' and lower(btrim(c.name))='cad import inc'
  and m.fixed_report_price and m.category=s.category and ltrim(m.upc,'0')=ltrim(s.upc,'0');

create or replace function private.credit_report_rows(target_company uuid,target_month date)
returns table(row_key text,category text,cells jsonb)
language sql stable security definer set search_path='' as $$
  select r.row_key,r.category,
    case when r.category not in ('GNA','Mix') or (catalog.price is null and batch.lot is null and batch.expiry is null) then r.cells else jsonb_build_array(
      r.cells->0,coalesce(to_jsonb(catalog.description),r.cells->1),r.cells->2,r.cells->3,
      coalesce(metadata.lot,batch.lot),
      coalesce(metadata.expiry,batch.expiry::text),
      coalesce(to_jsonb(catalog.price),r.cells->6),
      coalesce(to_jsonb(round(abs(private.eva_credit_report_number(r.cells->>2))*catalog.price,2)),r.cells->7)
    ) end
  from private.credit_report_rows_before_midway_catalog(target_company,target_month) r
  left join public.credit_report_edits e on e.company_id=target_company and e.report_month=target_month
    and e.row_key=r.row_key and r.category in ('GNA','Mix')
  cross join lateral (
    select coalesce(nullif(btrim(e.lot),''),nullif(btrim(r.cells->>4),'')) as lot,
           coalesce(nullif(btrim(e.expiry),''),nullif(btrim(r.cells->>5),'')) as expiry
  ) metadata
  left join lateral (
    select min(p.price) as price,
      case when count(distinct p.description)=1 then min(p.description) end as description from public.credit_midway_products p
    where p.company_id=target_company and p.category=r.category and p.fixed_report_price
      and ltrim(p.upc,'0')=ltrim(btrim(r.cells->>0),'0')
    having count(distinct p.price)=1
  ) catalog on r.category in ('GNA','Mix')
  left join lateral (
    select b.lot,b.expiry
    from private.eva_midway_november_name_reference b
    where target_month=date '2026-11-01' and b.company_id=target_company and b.category=r.category
      and private.eva_midway_product_name_key(b.product_name)=private.eva_midway_product_name_key(r.cells->>1)
      and private.eva_midway_product_name_key(r.cells->>1)<>''
      and (metadata.lot is null or upper(metadata.lot)=upper(b.lot))
      and (metadata.expiry is null or metadata.expiry in (
        b.expiry::text,to_char(b.expiry,'MM/YY'),to_char(b.expiry,'MM/YYYY')))
    order by (b.expiry is not null) desc,b.frequency desc,b.expiry desc nulls last,b.lot
    limit 1
  ) batch on r.category in ('GNA','Mix')
$$;
revoke all on function private.credit_report_rows(uuid,date) from public,anon,authenticated;

commit;
