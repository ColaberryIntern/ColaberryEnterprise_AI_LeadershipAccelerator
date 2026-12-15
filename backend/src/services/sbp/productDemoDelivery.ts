/**
 * productDemoDelivery: the brief section that answers what the client is
 * actually walking away with - who opens it, on what, and how they get in.
 *
 * ## Why it is its own module
 *
 * It arrived with `productDemoStory.ts` at exactly the 500-line hard ceiling,
 * and landing it inline left that file at 499. A file one line under a ceiling
 * is a ceiling violation waiting for whoever touches it next, so the seam is
 * taken now rather than paid for later.
 *
 * It also earns the separation on its own terms: `productDemoStory.ts` decides
 * what the deck CONTAINS, and this decides how the deck handles a question
 * nobody has answered. Those fail differently. The first fails by omitting a
 * screen; this one fails by inventing a phone app that was never scoped.
 *
 * PURE. Same plan in, same lines out.
 */
import type { BuildPlan } from './planContract';
import { bullet } from './commandCenterTabContext';
import {
  DIMENSION_QUESTION, audienceRequirements, idsOf, intakeRequirements, unansweredDimensions,
} from './planAudiences';

/** The "who opens it" screen, as brief lines. Empty plan in, still a usable section out. */
export function deliverySection(plan: BuildPlan): string[] {
  const lines: string[] = [];

  /*
   * WHO OPENS IT, ON WHAT, AND HOW THEY GET IN.
   *
   * Ali, 2026-12-13, on the deck this brief produced: "I still don't know if this is an app, a
   * Voice Agent system - what are they walking away with? ... Will it be used on a phone, tablet,
   * QR Code access? Mgmt Access. Who uses what?"
   *
   * The section above now says HOW MANY screens. A count is not a product. These three questions
   * are the ones a buyer asks next, and the plan answers at most one of them, so the brief has to
   * handle two cases without blurring them: evidence the runner should read, and a decision
   * nobody has made. Guessing the second is how a deck promises a phone app that was never
   * scoped.
   */
  const audienceReqs = audienceRequirements(plan);
  const intakeReqs = intakeRequirements(plan);
  const unanswered = unansweredDimensions(plan);

  lines.push('### Who opens it, on what, and how they get in');
  lines.push('');
  lines.push(
    'A reader who knows how many screens there are still does not know what they are buying. '
    + 'Answer these three on one screen, placed immediately after the first, and answer them in '
    + 'the client\'s own vocabulary rather than ours.',
  );
  lines.push('');

  if (audienceReqs.length) {
    lines.push(bullet(
      `**Who uses what.** Read ${idsOf(audienceReqs).join(', ')} and name every audience they `
      + 'name, including anyone outside the company. Then put each named audience beside the '
      + 'workspace they open, as a two-column map a reader can follow with a finger. An audience '
      + 'the requirements name but no workspace serves is the most useful thing on this screen: '
      + 'show it, do not quietly drop it.',
    ));
  } else {
    lines.push(bullet(
      '**Who uses what.** Nothing in the plan names an audience, so build the map from the '
      + 'workspace names themselves and say in one line that the roles are inferred from the '
      + 'workspaces rather than stated.',
    ));
  }

  if (intakeReqs.length) {
    lines.push(bullet(
      `**How work arrives.** ${idsOf(intakeReqs).join(', ')} describe how a job reaches this `
      + 'system. Draw every arrival path the requirements name, each as its own entry point. Do '
      + 'not merge two channels into one box because they end at the same screen.',
    ));
  }

  for (const dim of unanswered) {
    lines.push(bullet(
      `**${DIMENSION_QUESTION[dim]}** NOTHING IN THE PLAN ANSWERS THIS. Put the question on the `
      + 'screen as an open decision with that wording, drawn as a choice still to be made, and '
      + 'make it visibly different from everything that is settled. Do NOT pick an answer, do '
      + 'not imply one, and do not let a picture answer it that the words do not: a drawing of a '
      + 'phone is a promise of a phone.',
    ));
  }

  if (!unanswered.length) {
    lines.push(bullet(
      '**Device, access and who answers an incoming call are all addressed somewhere in the '
      + 'plan.** Find where, say what it says, and cite the requirement, so a reader can tell '
      + 'these were decided rather than assumed.',
    ));
  }

  lines.push('');
  lines.push(
    '**Management access is its own row on that map, never an afterthought.** Whoever runs this '
    + 'business opens something different from whoever works a shift in it, and a deck that '
    + 'shows only the shift view leaves the person signing the contract unable to see '
    + 'themselves in it.',
  );
  lines.push('');


  return lines;
}
