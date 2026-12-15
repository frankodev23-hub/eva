select to_regprocedure('private.eva_intelligence_customers(uuid,text)') is not null as customer_scope,
       to_regprocedure('eva_sync.ev_modified(text)') is not null as source_version,
       to_regclass('eva_sync.open_balance_seen') is not null as observed_documents;
