SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname='eva_compact' ORDER BY tablename;
SELECT eva_compact.capacity();
SELECT source, cardinality(header_fields) AS header_fields, cardinality(line_fields) AS line_fields FROM eva_compact.source_layout ORDER BY source;
