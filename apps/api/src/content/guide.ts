/**
 * Rules, formats and words, written for Wedge in plain English so the app can show them without a licence.
 * The Rules of Golf are the R&A's and USGA's copyright: nothing here copies them. Each rule gives its number,
 * so anyone can check it against the official text. Written from the 2023 edition, which runs until 2028.
 */
export type GuideKind = "rule" | "format" | "word";
export interface GuideEntry { id: string; kind: GuideKind; group: string; title: string; text: string; penalty?: string; rule?: string; also?: string }

type R = [id: string, group: string, title: string, rule: string, penalty: string, text: string, also?: string];
const RULES: R[] = [
  ["lost-ball", "Ball trouble", "Lost ball", "18.2", "One stroke, and you replay the shot", "You have three minutes from when you start looking. If it isn't found and identified by then, go back and play again from where you hit the last one.", "missing cannot find search time stroke and distance"],
  ["out-of-bounds", "Ball trouble", "Out of bounds", "18.2", "One stroke, and you replay the shot", "The ball is out only when all of it is past the boundary. Go back and play again from where you hit the last one.", "ob white stakes fence"],
  ["provisional-ball", "Ball trouble", "Provisional ball", "18.3", "None for playing it", "If your ball might be out of bounds, or lost somewhere other than a penalty area, say you're playing a provisional and hit another. If you find the first one in time and in bounds, you must carry on with it.", "second ball save time"],
  ["unplayable-ball", "Ball trouble", "Unplayable ball", "19", "One stroke", "You can call your ball unplayable anywhere except in a penalty area. Then choose: replay the last shot, drop on a line going straight back from the hole through the ball, or drop within two club-lengths of the ball, no nearer the hole.", "bush tree stuck drop"],
  ["unplayable-in-bunker", "Bunkers", "Unplayable in a bunker", "19.3", "One stroke, or two to drop outside", "The usual choices apply, but the line and two club-length drops must stay in the bunker. For two strokes in all, you can drop outside it on a line going straight back from the hole through the ball.", "sand"],
  ["wrong-ball", "Ball trouble", "Playing the wrong ball", "6.3c", "Two strokes, or loss of hole in match play", "Shots with the wrong ball don't count. In stroke play, go back and finish with your own ball before you start the next hole, or you're disqualified.", "someone else's ball mistake"],
  ["wrong-place", "Ball trouble", "Playing from the wrong place", "14.7", "Two strokes, or loss of hole in match play", "In stroke play you normally finish the hole with that ball. If it gained you a big advantage, you must put it right before starting the next hole.", "dropped wrong spot"],
  ["ball-moved-by-you", "Ball trouble", "You move your ball by accident", "9.4", "One stroke, and put it back", "There's no penalty if it happens on the putting green, or while you're looking for the ball. Either way, put it back where it was.", "knocked kicked accidentally moved"],
  ["ball-moved-by-wind", "Ball trouble", "Wind or water moves your ball", "9.3", "None", "Play it from where it stops. The exception is on the green: if you'd already marked, lifted and replaced it, put it back.", "natural forces rolled gravity"],
  ["ball-moved-by-other", "Ball trouble", "Someone or something else moves your ball", "9.6", "None", "If a person, an animal or another ball moves yours while it's still, put it back. If you don't know the exact spot, use your best estimate.", "outside influence dog bird spectator"],
  ["ball-hits-something", "Ball trouble", "Your moving ball hits something", "11.1", "Usually none", "If it hits you, your bag, a person or an animal by accident, play it where it stops. In stroke play, a putt from the green that hits another ball sitting on the green costs two strokes.", "deflection hits buggy partner"],
  ["ball-damaged", "Ball trouble", "Cut or cracked ball", "4.2c", "None", "If the ball gets cut or cracked during the hole you're playing, you can swap it. Scuffs, scratches and worn paint don't count. Mark the spot before you lift it.", "replace change ball"],
  ["identify-ball", "Ball trouble", "Lifting to identify your ball", "7.3", "None if done properly", "You can lift a ball to check it's yours. Mark the spot first, and don't clean it more than you need to. Skip either and it costs a stroke.", "mark check"],
  ["double-hit", "The swing", "Hitting the ball twice in one swing", "10.1a", "None", "If the club strikes the ball more than once by accident, it counts as one shot.", "double tap"],
  ["dropping", "Relief", "How to drop", "14.3", "None", "Hold the ball at knee height and let it fall straight down. It must land and stay in the relief area. If two drops both roll out, place the ball where the second one first touched the ground.", "knee height re-drop"],
  ["cart-paths", "Relief", "Paths, sprinkler heads and buildings", "16.1", "None", "If something fixed and artificial gets in the way of your ball, stance or swing, find the nearest place where it doesn't. Drop within one club-length of that, no nearer the hole. This doesn't apply in a penalty area.", "immovable obstruction buggy path free drop"],
  ["temporary-water", "Relief", "Puddles", "16.1", "None", "Water that isn't meant to be there and shows before or after you take your stance gives you a free drop, within one club-length of the nearest clear spot. Dew and frost don't count.", "casual water standing water rain"],
  ["ground-under-repair", "Relief", "Ground under repair and animal holes", "16.1", "None", "Marked ground under repair and holes dug by animals give you a free drop, within one club-length of the nearest clear spot, no nearer the hole.", "gur rabbit scrape"],
  ["embedded-ball", "Relief", "Plugged ball", "16.3", "None", "If your ball is stuck in its own pitch mark, away from bunkers and penalty areas, you can lift and clean it. Drop within one club-length of the spot right behind it, no nearer the hole.", "embedded mud plug"],
  ["loose-impediments", "Relief", "Leaves, twigs and stones", "15.1", "None, unless your ball moves", "You can clear loose natural things anywhere, bunkers included. If that makes your ball move, put it back and add a stroke. On the green there's no penalty.", "loose impediments natural objects"],
  ["movable-objects", "Relief", "Rakes, bottles and signs", "15.2", "None", "You can move artificial things that shift easily, anywhere on the course. If your ball moves when you do, put it back.", "movable obstruction rake stake"],
  ["boundary-objects", "Relief", "Boundary fences and stakes", "8.1a", "Two strokes, or loss of hole in match play, for moving one", "Leave anything that marks the boundary where it is. It doesn't give you a free drop either.", "white stake wall"],
  ["penalty-area", "Penalty areas", "Ball in a penalty area", "17.1", "One stroke to drop out", "You can play it as it lies for nothing. For one stroke you can replay the last shot, or drop on a line going straight back from the hole through where the ball last crossed the edge.", "water hazard pond stream yellow stakes"],
  ["red-penalty-area", "Penalty areas", "Red penalty areas", "17.1d", "One stroke", "Red gives you one more choice than yellow: drop within two club-lengths of where the ball last crossed the edge, no nearer the hole.", "lateral water hazard red stakes"],
  ["club-in-penalty-area", "Penalty areas", "Touching the ground in a penalty area", "17.1b", "None", "You can rest your club on the ground, take practice swings and clear loose things, just as you would on the fairway.", "ground club hazard"],
  ["bunkers", "Bunkers", "What you can't do in a bunker", "12.2b", "Two strokes, or loss of hole in match play", "Before your shot, don't test the sand, rest the club right in front of or behind the ball, or touch the sand with a practice swing or your backswing. You can clear leaves and stones, and lean on a club to rest.", "sand trap ground club practice swing"],
  ["green-mark-and-clean", "On the green", "Marking and cleaning on the green", "13.1b", "None if marked. One stroke if not", "You can lift and clean your ball on the green whenever you like. Mark the spot first and put it back on the same spot.", "marker lift putting green"],
  ["green-repair", "On the green", "Repairing the green", "13.1c", "None", "You can fix pitch marks, spike marks, old hole plugs and other damage before you putt. You can't smooth out natural bumps or ordinary wear.", "ball mark line of putt"],
  ["flagstick", "On the green", "Leaving the flag in", "13.2", "None", "You can putt with the flag in. There's no penalty if your ball hits it. Decide before you play the shot.", "pin flagstick"],
  ["ball-on-lip", "On the green", "Ball hanging over the hole", "13.3", "One stroke if it drops late", "Walk up at a normal pace, then you have ten seconds. If it drops in that time, your last shot counts as holed. After that, add a stroke.", "overhanging lip edge"],
  ["concessions", "Match play", "Gimmes", "3.2b", "None", "In match play you can give your opponent their next shot, a hole or the match. Once given it can't be refused or taken back. In stroke play every putt has to be holed.", "concede concession conceded putt"],
  ["order-of-play", "Playing the round", "Who plays first", "6.4", "Usually none", "In stroke play, whoever's ready can play when it's safe. In match play the player furthest away goes first, and if you play out of turn your opponent can make you play it again.", "ready golf honour turn"],
  ["pace-of-play", "Playing the round", "Pace of play", "5.6", "Set by whoever runs the event", "The Rules suggest taking no more than 40 seconds for a shot once it's your turn. A competition can set its own limits and penalties.", "slow play time"],
  ["tee-area", "Playing the round", "Teeing off from the wrong place", "6.1b", "Two strokes in stroke play", "Tee up between the markers, or up to two club-lengths behind them. In stroke play, if you get it wrong, play again from the right place. In match play your opponent can make you replay it.", "tee markers teeing area ahead"],
  ["late-start", "Playing the round", "Late for your tee time", "5.3a", "Two strokes, or loss of the first hole in match play", "That's for arriving up to five minutes late. After five minutes you're disqualified.", "start time missed tee time"],
  ["fourteen-clubs", "Playing the round", "Too many clubs", "4.1b", "Two strokes a hole, up to four", "You can carry 14 clubs. In match play you lose a hole for each hole played with too many, up to two. Take the extra club out of play as soon as you notice.", "14 clubs bag limit"],
  ["damaged-club", "Playing the round", "Club damaged during the round", "4.1a", "None", "If a club is damaged and you didn't do it in anger, you can keep using it, have it repaired or replace it.", "broken shaft"],
  ["distance-devices", "Playing the round", "Rangefinders and GPS", "4.3a", "Two strokes, or loss of hole in match play, for using one you can't", "You can measure distance. You can't use a device to measure slope, or to tell you which club or line to play. Some competitions ban them altogether.", "laser slope app watch"],
  ["advice", "Playing the round", "Asking for advice", "10.2a", "Two strokes, or loss of hole in match play", "Only your partner and caddies can tell you which club to use or how to play the shot. Anyone can tell you facts everyone could know, such as a distance or where the flag is.", "what club did you hit"],
  ["practice", "Playing the round", "Practising on the course", "5.5", "Two strokes, or loss of hole in match play", "Don't play practice shots during a hole. Between holes you can putt or chip near the green you've just finished, on a practice green or by the next tee, as long as you don't hold anyone up.", "warm up practice putt"],
  ["improving-lie", "Playing the round", "Improving your lie", "8.1", "Two strokes, or loss of hole in match play", "Play the ball as it lies. Don't bend or break anything growing, or press down the ground, to give yourself an easier shot.", "play as it lies branches flatten"],
  ["scorecard", "Scoring", "Signing your card", "3.3b", "Disqualified for a score that's too low", "In stroke play, each hole's score must be right and the card signed by you and your marker. If you sign for a score that's too high, it stands.", "wrong score marker certify"],
  ["preferred-lies", "Local rules", "Preferred lies", "Model Local Rule E-3", "None", "Also called winter rules or lift, clean and place. You can only do it when the club or competition says so, and they set how far you can move the ball.", "winter rules lift clean and place"],
  ["drop-instead-of-replay", "Local rules", "Dropping instead of going back", "Model Local Rule E-5", "Two strokes", "Some clubs let you drop near where your ball was lost or went out, instead of walking back. It only applies if the club has brought it in, and it isn't meant for elite competitions.", "lost ball alternative stroke and distance"],
  ["disabilities", "Playing the round", "Golfers with disabilities", "25", "None", "Changes to the Rules help players who are blind, use a wheeled device, are amputees or have an intellectual disability. For example, a blind player can have help lining up.", "adaptive wheelchair blind"],
];

type F = [id: string, group: string, title: string, text: string, also?: string];
const FORMATS: F[] = [
  ["stroke-play", "On your own", "Stroke play", "Count every shot. The lowest total wins.", "medal strokeplay"],
  ["match-play", "Head to head", "Match play", "Win holes, not shots. The lower score wins the hole, and the match ends when someone is further ahead than there are holes left. 3&2 means three up with two to play.", "matchplay"],
  ["stableford", "On your own", "Stableford", "Score points against par after your handicap strokes: one for a bogey, two for a par, three for a birdie, four for an eagle and five for an albatross. Double bogey or worse scores nothing. Most points wins.", "points"],
  ["maximum-score", "On your own", "Maximum score", "Stroke play with a cap on each hole, such as double par. Once you reach it, pick up and move on.", "cap pick up"],
  ["par-bogey", "On your own", "Par or bogey", "Play each hole as a match against par. Beat it to win the hole, match it to halve. Finish as many up as you can.", "against par"],
  ["fourball", "Pairs", "Fourball", "Two players a side, each with their own ball. The better score of the two counts on each hole.", "four-ball better ball betterball"],
  ["foursomes", "Pairs", "Foursomes", "Two players share one ball and take turns to hit it. One tees off on the odd holes, the other on the even ones.", "alternate shot"],
  ["greensomes", "Pairs", "Greensomes", "Both players tee off, pick the better drive, then take turns from there.", "modified foursomes scotch"],
  ["chapman", "Pairs", "Chapman", "Both players tee off and swap balls for the second shot. Then pick one ball and take turns to finish. Also called Pinehurst.", "pinehurst"],
  ["scramble", "Teams", "Scramble", "Everyone tees off, the team picks the best shot, and everyone plays from there until it's holed. In a Texas scramble each player's drive usually has to be used a set number of times.", "texas scramble ambrose"],
  ["shamble", "Teams", "Shamble", "Everyone tees off and the team picks the best drive. From there everyone plays their own ball, and the best score or scores count.", "bramble"],
  ["best-ball", "Teams", "Best ball", "Everyone plays their own ball. The team counts its best score, or best two, on each hole.", "team stableford"],
  ["skins", "Games within a round", "Skins", "Each hole is worth a skin, won by the lowest score outright. If it's tied, the skin rolls over to the next hole.", "money game carryover"],
  ["nassau", "Games within a round", "Nassau", "Three matches in one: the front nine, the back nine and the full 18.", "front back overall"],
  ["wolf", "Games within a round", "Wolf", "For four players. Each hole has a wolf, who watches the drives and picks a partner, or takes on everyone alone for more points.", "lone wolf"],
  ["bingo-bango-bongo", "Games within a round", "Bingo bango bongo", "Three points a hole: first on the green, closest once everyone is on, and first in the hole.", "points game"],
];

const WORDS: F[] = [
  ["par", "Scoring", "Par", "The score a very good player would expect on a hole, allowing two putts."],
  ["birdie", "Scoring", "Birdie", "One under par on a hole."],
  ["eagle", "Scoring", "Eagle", "Two under par on a hole."],
  ["albatross", "Scoring", "Albatross", "Three under par on a hole. Americans call it a double eagle.", "double eagle"],
  ["bogey", "Scoring", "Bogey", "One over par on a hole. Two over is a double bogey."],
  ["hole-in-one", "Scoring", "Hole in one", "Your tee shot goes in. Also called an ace.", "ace"],
  ["gross-net", "Scoring", "Gross and net", "Gross is every shot you took. Net is gross less your handicap strokes.", "nett"],
  ["stroke-index", "Scoring", "Stroke index", "Ranks the holes from 1 to 18 for handicap strokes. If you get five strokes, you get one on each of the holes ranked 1 to 5.", "si handicap hole"],
  ["course-rating", "Scoring", "Course rating", "What a scratch golfer should score from a set of tees in normal conditions, to one decimal place.", "cr scratch"],
  ["slope-rating", "Scoring", "Slope rating", "How much harder a course gets for a bogey golfer than for a scratch golfer. It runs from 55 to 155, and 113 is standard.", "sr"],
  ["handicap-index", "Scoring", "Handicap index", "A number for how well you can play, which goes with you to any course. Clubs and national bodies issue it under the World Handicap System.", "whs hcp"],
  ["course-handicap", "Scoring", "Course handicap", "The strokes you get on one course from one set of tees, worked out from your handicap index.", "whs"],
  ["green-in-regulation", "Scoring", "Green in regulation", "On the green with two putts left for par: one shot on a par 3, two on a par 4, three on a par 5.", "gir"],
  ["up-and-down", "Scoring", "Up and down", "One shot onto the green and one putt."],
  ["links", "Courses", "Links", "A course on sandy ground by the sea, usually firm, open and windy with few trees.", "seaside"],
  ["parkland", "Courses", "Parkland", "An inland course with lush grass and plenty of trees."],
  ["heathland", "Courses", "Heathland", "An inland course on sandy ground with heather and gorse."],
  ["dogleg", "Courses", "Dogleg", "A hole that bends left or right on the way to the green."],
  ["fairway", "Courses", "Fairway", "The mown stretch between the tee and the green."],
  ["rough", "Courses", "Rough", "The longer grass either side of the fairway."],
  ["fringe", "Courses", "Fringe", "The band of slightly longer grass around the green. Also called the apron or collar.", "apron collar"],
  ["pitch-mark", "Courses", "Pitch mark", "The dent a ball makes when it lands on the green. Repair yours.", "ball mark"],
  ["divot", "Courses", "Divot", "The piece of turf a shot takes out, or the hole it leaves."],
  ["stimp", "Courses", "Stimp", "Green speed: how many feet a ball rolls from a small ramp called a Stimpmeter. Higher is faster.", "green speed stimpmeter"],
  ["shotgun-start", "Courses", "Shotgun start", "Every group starts at once, each on a different hole."],
  ["temporary-greens", "Courses", "Temporary greens", "Mown patches short of the real greens, used to protect them in frost or bad weather.", "temps winter greens"],
  ["draw-fade", "The ball", "Draw and fade", "Gentle curves. For a right-hander a draw moves right to left, and a fade left to right."],
  ["hook-slice", "The ball", "Hook and slice", "Bigger curves than you wanted. For a right-hander a hook goes hard left, and a slice hard right."],
  ["carry", "The ball", "Carry", "How far the ball flies before it lands. Total distance adds the roll."],
  ["backspin", "The ball", "Spin rate", "How fast the ball spins backwards, in turns a minute. More spin climbs and stops, less spin runs.", "rpm"],
  ["launch-angle", "The ball", "Launch angle", "How steeply the ball leaves the club, in degrees."],
  ["smash-factor", "The ball", "Smash factor", "Ball speed divided by club speed. It shows how cleanly you hit it."],
  ["loft", "Clubs", "Loft", "How far the club face leans back, in degrees. More loft goes higher and shorter."],
  ["lie-angle", "Clubs", "Lie angle", "The angle between the shaft and the ground. Wrong for your height or swing, it sends the ball left or right."],
  ["bounce", "Clubs", "Bounce", "The angle on the bottom of a wedge that stops it digging in. More helps in soft sand, less on firm ground."],
  ["offset", "Clubs", "Offset", "How far the face sits behind the front of the shaft. More offset can help reduce a slice."],
  ["moi", "Clubs", "MOI", "How well a club head resists twisting when you miss the middle. Higher is more forgiving.", "forgiveness moment of inertia"],
  ["shaft-flex", "Clubs", "Shaft flex", "How much the shaft bends, from ladies and senior to regular, stiff and extra stiff. There's no shared standard, so one maker's stiff can be another's regular.", "regular stiff"],
  ["fore", "On the course", "Fore!", "Shout it straight away if your ball might hit someone."],
  ["honour", "On the course", "Honour", "The right to tee off first, normally won by the best score on the last hole.", "honor"],
  ["mulligan", "On the course", "Mulligan", "A free second go at a bad shot. Friendly games only: the Rules don't allow it."],
  ["marker", "On the course", "Marker", "The person who keeps your score in stroke play. Also the coin or disc you put down behind your ball."],
];

export const EDITION = "2023";
export const GUIDE_NOTE = "Wedge's own summary of the 2023 Rules of Golf, not the official text. It hasn't been checked by a referee yet, so check the rule number before relying on it in a competition.";
export const GUIDE: GuideEntry[] = [
  ...RULES.map(([id, group, title, rule, penalty, text, also]) => ({ id: `rule-${id}`, kind: "rule" as const, group, title, text, penalty, rule, ...(also && { also }) })),
  ...FORMATS.map(([id, group, title, text, also]) => ({ id: `format-${id}`, kind: "format" as const, group, title, text, ...(also && { also }) })),
  ...WORDS.map(([id, group, title, text, also]) => ({ id: `word-${id}`, kind: "word" as const, group, title, text, ...(also && { also }) })),
];

const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const SMALL = new Set("a an and are can do does for from get hit how i if in is it me my of on or the to was what when where which with you your".split(" "));
const SEARCH = GUIDE.map((g) => ({ g, title: ` ${fold(`${g.title} ${g.also ?? ""}`)}`, all: ` ${fold(`${g.title} ${g.also ?? ""} ${g.group} ${g.text} ${g.rule ?? ""}`)}` }));
/** Entries with the words asked for, closest first. Words in a title count for more, and a question doesn't need every word to match. */
export function findGuide(q: string, kind = ""): GuideEntry[] {
  const pool = SEARCH.filter((s) => !kind || s.g.kind === kind);
  const words = fold(q).split(" ").filter((w) => w && !SMALL.has(w)).slice(0, 12);
  if (!words.length) return q.trim() ? [] : pool.map((s) => s.g);
  const scored = pool.map((s) => ({ g: s.g, all: words.every((w) => s.all.includes(` ${w}`)), n: words.reduce((n, w) => n + (s.title.includes(` ${w}`) ? 3 : s.all.includes(` ${w}`) ? 1 : 0), 0) })).filter((s) => s.n);
  const full = scored.filter((s) => s.all);
  return (full.length ? full : scored).sort((a, b) => b.n - a.n).map((s) => s.g).slice(0, full.length ? 200 : 12);
}
