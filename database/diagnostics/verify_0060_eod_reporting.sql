-- v100.3 · End Of Day reporting verification
SELECT
  to_regprocedure('public.eod_report_rows(timestamp with time zone,timestamp with time zone)') IS NOT NULL AS eod_rpc_installed,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='sales_invoices' AND column_name='insurance_company') AS insurance_company_column,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='sales_invoices' AND column_name='insurance_plan') AS insurance_plan_column,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='sales_invoices' AND column_name='credit_company') AS credit_company_column,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='payments' AND column_name='card_type') AS card_type_column,
  has_function_privilege('authenticated','public.eod_report_rows(timestamp with time zone,timestamp with time zone)','EXECUTE') AS authenticated_can_execute;
