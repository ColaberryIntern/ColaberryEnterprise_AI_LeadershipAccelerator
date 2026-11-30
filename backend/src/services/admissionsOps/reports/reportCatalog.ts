/**
 * The blueprint's 13 recurring reports (kit SPEC 4.11, blueprint section VII), with their cadences. A report whose
 * sources are not connected names the system it needs and is never built from guesses.
 */
import type { Cadence } from './reportPeriods';

export type ReportId =
  | 'opportunity_pipeline' | 'enrollment_conversion' | 'free_to_paid' | 'monthly_cohorts' | 'da_cohort_ipbc' | 'payment_plans'
  | 'failed_outstanding_payments' | 'tfc_reconciliation' | 'withdrawals_suspensions' | 'twc_wioa_financial' | 'support_performance'
  | 'membership_retention' | 'executive_recap';

export interface ReportDef { id: ReportId; title: string; cadences: Cadence[]; needs: { system: string; what: string } | null }

export const REPORTS: ReportDef[] = [
  { id: 'opportunity_pipeline', title: 'Opportunity pipeline', cadences: ['weekly'], needs: null },
  { id: 'enrollment_conversion', title: 'Enrollment and conversion', cadences: ['daily', 'weekly'], needs: null },
  { id: 'free_to_paid', title: 'AI conversion to a paid membership', cadences: ['weekly'], needs: null },
  { id: 'monthly_cohorts', title: 'Monthly AI cohorts', cadences: ['weekly', 'monthly'], needs: null },
  { id: 'da_cohort_ipbc', title: 'DA cohort completion and IPBC progress', cadences: ['weekly'], needs: { system: 'retool', what: 'Retool, where the Data Analytics cohorts and IPBC progress are kept' } },
  { id: 'payment_plans', title: 'Payment plan enrollment', cadences: ['weekly'], needs: null },
  { id: 'failed_outstanding_payments', title: 'Failed and outstanding payments', cadences: ['daily', 'weekly'], needs: null },
  { id: 'tfc_reconciliation', title: 'TFC reconciliation', cadences: ['monthly'], needs: null },
  { id: 'withdrawals_suspensions', title: 'Withdrawals and suspensions', cadences: ['weekly', 'monthly'], needs: null },
  { id: 'twc_wioa_financial', title: 'TWC and WIOA financial reports', cadences: ['monthly'], needs: { system: 'sheets', what: 'Google Sheets, where the workforce invoices are kept' } },
  { id: 'support_performance', title: 'Student support performance', cadences: ['weekly'], needs: { system: 'zendesk', what: 'Zendesk, where the support tickets and response times are kept' } },
  { id: 'membership_retention', title: 'Membership retention and renewals', cadences: ['monthly'], needs: null },
  { id: 'executive_recap', title: 'Executive operations recap', cadences: ['weekly'], needs: null },
];
export const REPORT_IDS = REPORTS.map((r) => r.id) as [ReportId, ...ReportId[]];
export const reportDef = (id: string) => REPORTS.find((r) => r.id === id) ?? null;
