import {
  ProviderUnavailableFailure,
  type OfficialImportCandidatePlanner,
  type OfficialSourceAdapter,
} from "./acquisition";
import { env } from "@/env";
import { createBitfanSchedulesAdapter } from "./adapters/bitfan-schedules";
import { createKabukiBitoAdapter } from "./adapters/kabuki-bito";
import { createSkiyakiCalendarAdapter } from "./adapters/skiyaki-calendar";
import { createTakarazukaRevueAdapter } from "./adapters/takarazuka-revue";
import { createTakarazukaGeneralSaleAdapter } from "./adapters/takarazuka-general-sale";
import { createShochikuTicketAdapter } from "./adapters/shochiku-ticket";
import { createVpassTicketAdapter } from "./adapters/vpass-ticket";
import { createTakarazukaFriendsAdapter } from "./adapters/takarazuka-friends";
import { createWordpressTribeEventsAdapter } from "./adapters/wordpress-tribe-events";
import { createGoogleCalendarIcsAdapter } from "./adapters/google-calendar-ics";
import { takarazukaPdfProvider } from "./adapters/takarazuka-pdf";
import { createEventCandidatePlanner } from "./event-candidate-planner";
import { createEventMatchRepository } from "./privileged/event-match-repository";
import { createTicketOpportunityMatchRepository } from "./privileged/ticket-opportunity-match-repository";
import { createTicketEventBindingRepository } from "./privileged/ticket-event-binding-repository";
import { createJevEventAligner } from "./privileged/jev-event-aligner";
import { createTicketOpportunityCandidatePlanner } from "./ticket-opportunity-candidate-planner";
import type { SourceExtractorFamily } from "./source-registry";

function unavailableAdapter(): OfficialSourceAdapter {
  return {
    acquire() {
      throw new ProviderUnavailableFailure();
    },
  };
}

const ADAPTERS: Readonly<Record<SourceExtractorFamily, OfficialSourceAdapter>> =
  {
    kabuki_bito: createKabukiBitoAdapter(),
    takarazuka_revue: createTakarazukaRevueAdapter(),
    takarazuka_general_sale: createTakarazukaGeneralSaleAdapter(),
    skiyaki_calendar: createSkiyakiCalendarAdapter(),
    shochiku_ticket: createShochikuTicketAdapter(),
    takarazuka_friends_pdf: createTakarazukaFriendsAdapter(
      takarazukaPdfProvider,
    ),
    bitfan_schedules: createBitfanSchedulesAdapter(),
    wordpress_tribe_events: createWordpressTribeEventsAdapter(),
    google_calendar_ics: createGoogleCalendarIcsAdapter(),
    ticket_foundation: createVpassTicketAdapter(),
    future_event: unavailableAdapter(),
  };

export function getSourceFamilyAdapter(
  family: SourceExtractorFamily,
): OfficialSourceAdapter {
  return ADAPTERS[family];
}

export function createFoundationCandidatePlanner(): OfficialImportCandidatePlanner {
  const events = createEventMatchRepository();
  const aligner = createJevEventAligner(env.JEV_API_KEY);
  const eventPlanner = createEventCandidatePlanner(events, aligner);
  const ticketPlanner = createTicketOpportunityCandidatePlanner(
    events,
    createTicketOpportunityMatchRepository(),
    aligner,
    createTicketEventBindingRepository(),
  );
  return {
    planEvent: eventPlanner.planEvent,
    planTicketOpportunity: ticketPlanner.planTicketOpportunity,
  };
}
