begin;
set local lock_timeout='2s';

create table private.eva_open_invoice_observations (
  company_id uuid not null,
  run_id uuid not null,
  source text not null default 'openInvoices' check(source='openInvoices'),
  published_at timestamptz not null,
  scope_hash text not null check(scope_hash ~ '^[a-f0-9]{64}$'),
  published_rows_hash text not null check(published_rows_hash ~ '^[a-f0-9]{64}$'),
  primary key(company_id,run_id),
  foreign key(company_id,run_id,source) references eva_sync.sync_runs(company_id,id,source)
);
create index eva_open_invoice_observations_recent on private.eva_open_invoice_observations(company_id,published_at desc);

create table private.eva_open_invoice_manifests (
  company_id uuid not null, run_id uuid not null,
  ordinal smallint not null check(ordinal between 1 and 4),
  search_id integer not null check((ordinal in (1,4) and search_id=2894) or (ordinal in (2,3) and search_id=2883)),
  capture_id uuid not null,
  started_at timestamptz not null, finished_at timestamptz not null check(finished_at>=started_at),
  raw_rows integer not null check(raw_rows>=0), unique_documents integer not null check(unique_documents between 0 and raw_rows),
  bytes bigint not null check(bytes>=0), raw_hash text not null check(raw_hash ~ '^[a-f0-9]{64}$'),
  scope_hash text not null check(scope_hash ~ '^[a-f0-9]{64}$'),
  keys_hash text not null check(keys_hash ~ '^[a-f0-9]{64}$'), rows_hash text not null check(rows_hash ~ '^[a-f0-9]{64}$'),
  totals jsonb not null check(jsonb_typeof(totals)='array'),
  origin_total integer check(origin_total>=0),
  -- The evidence store must keep these objects private and retain them for the review period.
  evidence_object text not null check(length(evidence_object) between 1 and 500),
  primary key(company_id,run_id,ordinal), unique(company_id,capture_id),
  foreign key(company_id,run_id) references private.eva_open_invoice_observations
);

create table private.eva_open_invoice_assessments (
  company_id uuid not null, run_id uuid not null, assessment_id uuid not null,
  evaluated_at timestamptz not null default clock_timestamp(), validator_version text not null,
  outcome text not null check(outcome in ('provisional','candidate_for_independent_review')),
  source_control jsonb, reconciliation jsonb,
  discrepancies jsonb not null check(jsonb_typeof(discrepancies)='object'),
  reasons text[] not null,
  primary key(company_id,run_id,assessment_id),
  foreign key(company_id,run_id) references private.eva_open_invoice_observations,
  check((outcome='provisional' and cardinality(reasons)>0) or
    (outcome='candidate_for_independent_review' and cardinality(reasons)=0 and source_control is not null and reconciliation is not null))
);
create index eva_open_invoice_assessments_recent on private.eva_open_invoice_assessments(company_id,run_id,evaluated_at desc);

alter table private.eva_open_invoice_observations enable row level security;
alter table private.eva_open_invoice_manifests enable row level security;
alter table private.eva_open_invoice_assessments enable row level security;
revoke all on private.eva_open_invoice_observations,private.eva_open_invoice_manifests,private.eva_open_invoice_assessments
from public,anon,authenticated,service_role;
commit;
