import { z } from 'zod';

/**
 * Opaque, branded identifiers for the TicketOpportunity sub-domain
 * . Defined here rather than in the shared `../ids.ts`
 * because this Task's directory boundary excludes that file.
 */

export const ticketOpportunityIdSchema = z.uuid().brand<'TicketOpportunityId'>();
export type TicketOpportunityId = z.infer<typeof ticketOpportunityIdSchema>;

export const ticketOpportunityMilestoneIdSchema = z.uuid().brand<'TicketOpportunityMilestoneId'>();
export type TicketOpportunityMilestoneId = z.infer<typeof ticketOpportunityMilestoneIdSchema>;
