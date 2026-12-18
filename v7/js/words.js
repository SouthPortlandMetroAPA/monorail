// Plain words for what the reader and the gatekeeper report by rule name. No text from a file, ever.
import { rktFmtDay } from './copied.js';

const many = (n, one, more) => n + ' ' + (n === 1 ? one : more || one + 's');

// "6 teams, 3 venues, 30 matches in 10 weeks, 1 no-play date, 1 playoff week"
export function countsLine(c) {
  return [many(c.teams, 'team'), many(c.venues, 'venue'), many(c.matches, 'match', 'matches') + ' in ' + many(c.weeks, 'week'),
    c.byes ? many(c.byes, 'bye') : null, c.noplay ? many(c.noplay, 'no-play date') : null,
    c.playoff ? many(c.playoff, 'playoff week') : null].filter(Boolean).join(', ');
}

// Problems that make a schedule impossible to save.
const STOPS = {
  session_unread: 'couldn’t read which session this is.',
  no_teams: 'couldn’t read any teams.',
  no_weeks: 'couldn’t read any matches.',
  team_name_unread: 'the team’s name couldn’t be read.',
  team_number_not_this_division: 'this team number doesn’t belong to the division.',
  slot_repeated: 'two different team lines share this number.',
  captain_print: 'this looks like a captain print, with people on it. Use the plain division schedule.',
  unknown_column: 'the team list has a column Monorail doesn’t know. It may hold people. Use the plain division schedule.',
};
// Problems that need the operator's look, and a tick, before saving.
const LOOKS = {
  date_unread: 'the date couldn’t be read, so this week is missing.',
  week_line_without_number: 'has matchups but no week number, so it is missing.',
  week_number_gap: 'the week before this one isn’t there.',
  week_words_unknown: 'has words instead of matchups, so it is missing.',
  matchup_unread: 'a matchup couldn’t be read.',
  two_venues_one_address: 'two different venue names share one address.',
  one_venue_two_addresses: 'one venue name is printed with two different addresses. Monorail would show them as one bar.',
  name_in_pieces: 'the team’s name is printed in pieces. Check it.',
  special_night: 'is marked as a night of play Monorail can’t show (playoffs, finals or a make-up), so it is missing.',
  week_empty_midway: 'is printed with no matchups, so it is missing.',
  line_unused: 'a line with matchups or a playoff week has no date, so it was left out.',
  team_twice_in_week: 'plays twice.',
  team_missing_in_week: 'has no match and no bye.',
  date_not_on_division_night: 'the date isn’t on the division’s night.',
  dates_out_of_order: 'the date is earlier than the one before it.',
  night_unread: 'couldn’t read the night it plays.',
  time_unread: 'couldn’t read the start time.',
  no_venue_at_all: 'no venue could be read, so no bar’s page will show this division.',
  division_twice_in_file: 'this division is in the file twice, and the two differ.',
  page_without_heading: 'a page with a schedule on it has no division heading, so it was left out.',
};
// Worth saying; nothing to decide.
const NOTES = {
  opponent_removed: 'its opponent isn’t on the team list, so it will show as No play.',
  no_matchup_in_week: 'has no matchup that week, so it will show as No play.',
  removed_team_matchup: 'a matchup for a team that isn’t on the team list was left out.',
  break_words_unknown: 'has words Monorail doesn’t know. It will show as No play.',
  week_without_matchups: 'is printed with no matchups, so it isn’t shown.',
  name_touches_venue: 'the name runs up against the venue. Both were read.',
  name_may_hold_venue: 'the name may have the venue’s name stuck on the end.',
  extra_on_team_lines: 'something extra is printed on the team lines. It was left out.',
};

function place(p) {
  const parts = [p.page ? 'page ' + p.page : null, p.week ? 'week ' + p.week : null, p.date && !p.week ? rktFmtDay(p.date) : null, p.team ? 'team ' + p.team : null].filter(Boolean);
  return parts.join(', ');
}
const up = s => s.charAt(0).toUpperCase() + s.slice(1);
const say = (p, words) => { const at = place(p); return up(at ? at + ': ' + words : words); };
const among = list => problems => problems.filter(p => p.rule in list).map(p => say(p, list[p.rule]));
export const looksOf = among(LOOKS);
export const notesOf = among(NOTES);
// A rule nobody wrote words for stops the save: better a question than a guess.
export const stopsOf = problems => problems.filter(p => !(p.rule in LOOKS) && !(p.rule in NOTES)).map(p => say(p, STOPS[p.rule] || 'something on this print couldn’t be read.'));
export const hasWords = rule => rule in STOPS || rule in LOOKS || rule in NOTES;

// `held` is true when an earlier schedule of this division is stored; `answer` is what the gatekeeper said.
export function saveTrouble(status, answer, held) {
  const still = held ? ' Nothing was saved; the old schedule is still showing.' : ' Nothing was saved.';
  if (status === 0) return 'Monorail didn’t answer, so this may or may not have been saved. Press Save changes again: saving twice does no harm.';
  if (status === 401) return 'You’re signed out on this browser.' + still;
  if (status === 409) return 'A venue needs your choice first.' + still;
  if (status === 400 && answer && /^[a-z_]+$/.test(answer.error || '')) return 'Monorail refused part of it (' + answer.error.replace(/_/g, ' ') + (/^[a-z]+(\[\d+\])?$/.test(answer.where || '') ? ', ' + answer.where : '') + ').' + still;
  return 'The save failed.' + still;
}
