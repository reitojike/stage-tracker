import * as durableImplementation from '../src/durableCandidate.mjs';
import * as eventImplementation from '../src/eventImport.mjs';
import * as ticketImplementation from '../src/ticketOpportunityImport.mjs';

export const durableContract =
  durableImplementation satisfies typeof import('../src/durableCandidate.d.ts');
export const eventContract = eventImplementation satisfies typeof import('../src/eventImport.d.ts');
export const ticketContract =
  ticketImplementation satisfies typeof import('../src/ticketOpportunityImport.d.ts');
