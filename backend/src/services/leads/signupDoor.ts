/**
 * The doors that make an Explorer account, and what each one may say about the person (BE7.2).
 *
 * createExplorerEnrollment was written for the Open House, so it labeled every lead `open_house` and its welcome said "you
 * signed up for a Colaberry Open House". A Monday build sign-up is neither. The default stays the Open House, so every
 * caller that names no door is unchanged.
 */
export type SignupDoor = 'open_house' | 'monday_build';

export interface SignupDoorFacts {
  /** leads.source and leads.form_type. */
  leadSource: string;
  /** Which welcome the person gets. Both are the Explorer welcome; only the lines about the event differ. */
  template: 'explorer' | 'monday_build';
}

const DOORS: Readonly<Record<SignupDoor, SignupDoorFacts>> = {
  open_house: { leadSource: 'open_house', template: 'explorer' },
  monday_build: { leadSource: 'monday_build', template: 'monday_build' },
};

export const signupDoor = (door: SignupDoor | undefined): SignupDoorFacts => DOORS[door ?? 'open_house'];
