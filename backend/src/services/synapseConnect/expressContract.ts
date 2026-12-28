import { z } from 'zod';
import { GENERAL_ID, listIndustries, opportunityKeys } from './expressLibrary';

/**
 * The Synapse Express contract (kit 03_ARCHITECTURE.md, "The Synapse Express contract"): what the visitor said, reduced
 * to choices from the library. Both the keyword matcher (SC3.2) and the model analyzer (SC3.4) return exactly this, so
 * everything downstream (ranking, figures, the screen) is the same whichever answered. It holds choices and quotes,
 * never numbers: figures come only from the library and returnModel.
 */
const industryIds: [string, ...string[]] = [GENERAL_ID, ...listIndustries().map((i) => i.id)];
const [firstKey, ...otherKeys] = opportunityKeys();
const keys: [string, ...string[]] = [firstKey, ...otherKeys];

export const EXPRESS_RESULT = z.object({
  industry_id: z.enum(industryIds),
  size: z.string().trim().min(1).max(80).nullable(),
  place: z.string().trim().min(1).max(80).nullable(),
  problems: z.array(z.object({
    opportunity_key: z.enum(keys).nullable(),
    quote: z.string().trim().min(1).max(300),
  }).strict()).max(10),
  custom_problem: z.string().trim().min(1).max(300).nullable(),
}).strict();

export type ExpressResult = z.infer<typeof EXPRESS_RESULT>;
export type ExpressAnalyzer = 'matcher' | 'model';
