-- EVA | Recuperar vencimientos de PH de noviembre de 2026.
-- Fuente: Creditos PH November expired date.xlsx, hoja Dates.
begin;

create temporary table eva_ph_noviembre_resultado (
  referencias integer, filas_completadas integer, filas_sin_coincidencia integer
) on commit drop;

do $eva$
declare
  empresa uuid;
  mes constant date := date '2026-11-01';
begin
  select id into strict empresa
  from public.companies
  where lower(btrim(name)) = 'cad import inc' and netsuite_account = '5616726';

  with referencias as (
    select lower(regexp_replace(btrim(ref->>0), '[[:space:]]+', ' ', 'g')) as producto,
           (ref->>1)::date as vencimiento
    from jsonb_array_elements($excel$
[
  ["PH Antigrip Cold & Cough x8 Gels", "2025-09-01"],
  ["PH Antigrip Tea Powder Day 18' (Manzanilla-Miel)", "2026-08-01"],
  ["PH Antigrip Tea Powder Night 18's", "2026-03-01"],
  ["PH Broncolito Jarabe 8oz", "2026-10-01"],
  ["PH broncomiel con ivy leaf", "2026-09-01"],
  ["PH BroncoMiel Jarabe 8oz", "2026-10-01"],
  ["PH Camphor Ointment 2oz", "2026-07-01"],
  ["PH Ceresmart Power & Energy 7V x 25ml", "2026-11-01"],
  ["PH Cura Hongos Antifungico 0.76oz", "2026-09-01"],
  ["PH Cura Hongos Crema 2oz", "2026-03-01"],
  ["PH Deprostat 60 caps", "2026-09-01"],
  ["PH desintox gas relief w probioticos 45 capsulas", "2026-02-01"],
  ["PH Dolex Children's Acetaminophen 4oz", "2026-08-01"],
  ["PH Dolex Extra Fuerte x24 tabs", "2026-03-01"],
  ["PH Dolex Fem Blister 24tabs", "2026-07-01"],
  ["PH Dolex Ibuprofen Children 4oz", "2026-01-01"],
  ["PH Dolo Ear Gotas 15ml", "2025-04-01"],
  ["PH Dr. Fibra 10 sobres", "2027-10-01"],
  ["PH El Piojito Sh 2oz", "2025-06-01"],
  ["PH Flexsport Roll on 2.5oz", "2025-05-01"],
  ["PH Girafkids Apetito 8oz", "2026-08-01"],
  ["PH Girafkids Immune Support 8oz", "2026-08-01"],
  ["PH Girafkids MultiVitaminas 8oz", "2026-08-01"],
  ["PH Glucosamina en Crema 5 oz", "2026-09-01"],
  ["PH Hidrocortisona c/Aloe Vera 2 oz", "2026-09-01"],
  ["PH Kofal Fuerte Rojo 2oz Pomada Analgesica", "2026-09-01"],
  ["PH Kofal Max Power Pain Gel 5 OZ.", "2026-09-01"],
  ["PH Kofal Original Azul 4oz Pomada Analgesica", "2026-03-01"],
  ["PH Limpieza de Colon 90 Caps", "2026-09-01"],
  ["PH Merthiolate 30ML", "2026-04-01"],
  ["PH Optim V Jabon Intimo 350 ml", "2025-10-01"],
  ["PH Optim V Maximum Strength Anti-Itch Cream", "2026-09-01"],
  ["PH Rapidol Naproxen x24 Tabs", "2026-06-01"],
  ["PH Rapidol Pomada de Arnica 2oz", "2025-04-01"],
  ["PH Rapidol Stomach Relief 8oz", "2026-08-01"],
  ["PH Rinon Sano 60 caps", "2026-09-01"],
  ["PH SacaCallos 0.5 Oz", "2026-09-01"],
  ["PH Salutari Chancapiedra 60caps", "2026-10-01"],
  ["PH Salutari Guanabana TE 20bags", "2026-07-01"],
  ["PH Salutari Presion Plus 60 caps", "2026-04-01"],
  ["PH Sanatos 6oz Day Syrup", "2026-10-01"],
  ["PH Sanatos 6oz Nigth Syrup", "2026-12-01"],
  ["PH Sanatos Boost 6oz", "2026-09-01"],
  ["PH Sanatos Children 4oz Cherry", "2026-10-01"],
  ["PH Sanatos Daytime 8 Gels", "2026-11-01"],
  ["PH Sanatos Tea Powder Day 6' (Manzanilla)", "2026-08-01"],
  ["PH Sanatos Tea Powder Night 6' (Eucalipto-Limon)", "2026-08-01"],
  ["PH Sanatos Toddlers 2oz Cherry", "2025-08-01"],
  ["PH Sanatos Turbo 6oz", "2026-11-01"],
  ["PH SanaTos X 6oz Cold & Sore Throat", "2026-04-01"],
  ["PH Sanatos X Children 4 Oz.", "2026-07-01"],
  ["PH Tabcin Extra Strength Cough y Cold 12 Softgels", "2025-12-01"],
  ["PH Triple Antibiotico 2 oz", "2026-09-01"],
  ["PH Ubredol 3 oz Muscle & Joint Pain Relief", "2026-05-01"],
  ["PH Parche Leon 6Pack", "2026-05-01"],
  ["PH Antigrip Efervescente Flu-Gripe Limon 72 Tabs", "2026-12-01"],
  ["PH Antigrip Efervescente Extra Fuerte Fresa 72 Tabs", "2026-12-01"],
  ["PH Antigrip Efervescente Gripe y Tos Uva 72 Tabs", "2026-12-01"],
  ["PH Laxomil 24 Tabs", "2028-08-01"],
  ["PH Urodel UTI 30 Caps", "2026-10-01"]
]
$excel$::jsonb) ref
  ), pendientes as materialized (
    select r.row_key,
      regexp_replace(lower(regexp_replace(btrim(r.cells->>7), '[[:space:]]+', ' ', 'g')),
        ' - producto en promoción$', '') as producto
    from private.credit_report_rows(empresa,mes) r
    left join public.credit_report_edits e
      on e.company_id=empresa and e.report_month=mes and e.row_key=r.row_key
    where r.category='PH'
      and nullif(btrim(r.cells->>8),'') is null
      and nullif(btrim(e.expiry),'') is null
  ), aplicadas as (
    insert into public.credit_report_edits as edicion
      (company_id,report_month,row_key,expiry,lot)
    select empresa,mes,p.row_key,to_char(ref.vencimiento,'YYYY-MM-DD'),''
    from pendientes p join referencias ref using (producto)
    on conflict (company_id,report_month,row_key) do update
      set expiry=excluded.expiry
      where nullif(btrim(edicion.expiry),'') is null
    returning row_key
  )
  insert into eva_ph_noviembre_resultado
  select (select count(*) from referencias),
         (select count(*) from aplicadas),
         (select count(*) from pendientes p
          where not exists (select 1 from referencias ref where ref.producto=p.producto));
end
$eva$;

select * from eva_ph_noviembre_resultado;
commit;
