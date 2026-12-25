/**
 * 大会ボード 試作版：処理ロジック
 * スプレッドシートに依存しない部分です。データの読み書きは db（Code.gs の SheetDb など）経由で行います。
 * db に必要なもの: all(table), insert(table, obj), update(table, id, patch), now(), newId(prefix)
 */

var INTENT = { YES: '出る', MAYBE: '検討中', NO: '出ない' };
var FORMAT = { SOLO: '個人', PAIR: 'ペア', TEAM: 'チーム' };
var T_STATUS = { OPEN: '受付中', CLOSED: '締切', DONE: '終了', CANCEL: '取消' };
var TEAM_STATUS = { OPEN: '募集中', DONE: '確定', CANCEL: '取消' };
/** 招待の状態。ENDED は、返事の前に満員・確定・解散になったもの */
var I_STATUS = { WAIT: '招待中', JOINED: '参加', DECLINED: '見送り', CANCEL: '取消', ENDED: '募集終了' };
var M_STATUS = { JOINED: '参加', LEFT: '離脱' };
/** 成績の選択肢。並びは画面の選択肢の順 */
var GRADES = ['優勝', '準優勝', '3位', 'ベスト4', '準決勝敗退', 'ベスト8', 'ベスト16', '決勝トーナメント進出', '2回戦敗退', '1回戦敗退', '予選敗退', '棄権', 'その他'];
/** 選ぶだけで順位が決まる成績 */
var GRADE_RANK = { '優勝': 1, '準優勝': 2, '3位': 3 };
/** 上位（本戦）のほかに行われたトーナメント。空は上位（本戦） */
var BRACKETS = ['中位', '下位'];
/** トーナメントに進んでいない成績。中位・下位とは組み合わせない */
var NO_BRACKET = ['予選敗退', '棄権'];
/** 選ぶだけで決まる順位。中位・下位では、優勝でも大会全体の1位ではないので決めない */
function fixedRank_(grade, bracket) { return bracket ? '' : GRADE_RANK[grade] || ''; }
/** 順位の数字がないときの並び順 */
var GRADE_SORT = { 'ベスト4': 4, '準決勝敗退': 4, 'ベスト8': 8, 'ベスト16': 16, '決勝トーナメント進出': 17, '2回戦敗退': 18, '1回戦敗退': 19, 'その他': 10000, '予選敗退': 10001, '棄権': 10002 };
var MAX_LINKS = 3;
var ROLE = { MEMBER: 'メンバー', ADMIN: '管理者' };

/** シート構成。key はプログラム内の名前、label はシートの見出し */
var SCHEMA = {
  users: [
    ['id', 'ID'], ['name', '名前'], ['role', '権限'], ['active', '有効'],
    ['createdAt', '登録日時'], ['selfRegistered', '本人登録'], ['checked', '管理者確認']
  ],
  tournaments: [
    ['id', 'ID'], ['name', '大会名'], ['date', '開催日'], ['organizer', '主催'], ['venue', '会場'],
    ['format', '形式'], ['min', '最小人数'], ['max', '最大人数'],
    ['answerDeadline', '回答締切'], ['teamDeadline', 'チーム確定締切'], ['status', '状態'], ['createdAt', '作成日時'],
    ['createdBy', '登録した人ID'], ['teamCount', '参加チーム数'], ['links', 'リンク']
  ],
  entries: [
    ['id', 'ID'], ['tournamentId', '大会ID'], ['userId', 'メンバーID'], ['userName', '名前（表示用）'],
    ['intent', '意思'], ['comment', 'ひとこと'], ['updatedAt', '更新日時']
  ],
  teams: [
    ['id', 'ID'], ['tournamentId', '大会ID'], ['name', 'チーム名'], ['leaderId', 'リーダーID'],
    ['status', '状態'], ['createdAt', '作成日時'], ['confirmedAt', '確定日時']
  ],
  team_members: [
    ['id', 'ID'], ['teamId', 'チームID'], ['tournamentId', '大会ID'], ['userId', 'メンバーID'],
    ['userName', '名前（表示用）'], ['status', '状態'], ['createdAt', '日時'], ['guest', 'サークル外']
  ],
  results: [
    ['id', 'ID'], ['tournamentId', '大会ID'], ['teamId', 'チームID'], ['grade', '成績'], ['rank', '順位'],
    ['note', 'ひとこと'], ['updatedBy', '入力した人ID'], ['updatedAt', '更新日時'], ['bracket', 'トーナメント']
  ],
  invites: [
    ['id', 'ID'], ['tournamentId', '大会ID'], ['teamId', 'チームID'], ['userId', 'メンバーID'], ['userName', '名前（表示用）'],
    ['invitedBy', '招待した人ID'], ['message', 'ひとこと'], ['status', '状態'], ['createdAt', '招待日時'], ['answeredAt', '返事日時']
  ],
  log: [
    ['id', 'ID'], ['at', '日時'], ['userId', '操作した人ID'], ['userName', '操作した人'], ['action', '操作'], ['detail', '内容']
  ]
};

var SHEET_NAMES = {
  users: 'メンバー', tournaments: '大会', entries: '参加意思', teams: 'チーム', team_members: '所属', results: '成績', invites: '招待', log: '操作記録'
};

/** 画面側が作ったIDを使う（保存前から同じIDで操作を続けられるように）。使えなければ新しく作る */
function pickId_(db, table, wanted, prefix) {
  if (wanted && /^[A-Z]{1,2}[A-Z0-9]{6,24}$/.test(String(wanted)) && !findById_(db, table, wanted)) return String(wanted);
  return db.newId(prefix);
}

/** 画面に渡す全データ（操作記録は除く） */
function apiSnapshot(db) {
  var out = {};
  ['users', 'tournaments', 'entries', 'teams', 'team_members', 'results', 'invites'].forEach(function (t) {
    out[t] = db.all(t).map(function (r) { var o = {}; for (var k in r) o[k] = r[k]; return o; });
  });
  return out;
}

function AppError(message) { this.message = message; this.isAppError = true; }

function fail_(msg) { throw new AppError(msg); }

function isTrue_(v) { return v === true || v === 'TRUE' || v === 'true' || v === 1 || v === '1'; }

function findById_(db, table, id) {
  var rows = db.all(table);
  for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === String(id)) return rows[i];
  return null;
}

function activeUsers_(db) {
  return db.all('users').filter(function (u) { return u.id && isTrue_(u.active); });
}

function requireUser_(db, userId) {
  var u = findById_(db, 'users', userId);
  if (!u || !isTrue_(u.active)) fail_('メンバーが見つかりません。名前を選び直してください。');
  return u;
}

function isAdmin_(user) { return user && user.role === ROLE.ADMIN; }

/** 大会を直したり状態を変えたりできるのは、登録した本人と管理者 */
function canManageTournament_(actor, t) { return !!actor && (isAdmin_(actor) || (!!t.createdBy && t.createdBy === actor.id)); }

function isGuest_(m) { return isTrue_(m.guest); }

function requireTournament_(db, tid) {
  var t = findById_(db, 'tournaments', tid);
  if (!t) fail_('大会が見つかりません。');
  t.min = Number(t.min) || 1;
  t.max = Number(t.max) || t.min;
  return t;
}

function requireOpen_(t, actor) {
  if (t.status !== T_STATUS.OPEN && !isAdmin_(actor)) fail_('この大会は「' + t.status + '」のため変更できません。');
}

function log_(db, actor, action, detail) {
  db.insert('log', { id: db.newId('L'), at: db.now(), userId: actor ? actor.id : '', userName: actor ? actor.name : '', action: action, detail: detail || '' });
}

function entryOf_(db, tid, uid) {
  var rows = db.all('entries');
  for (var i = 0; i < rows.length; i++) if (rows[i].tournamentId === tid && rows[i].userId === uid) return rows[i];
  return null;
}

function joinedMembers_(db, teamId) {
  return db.all('team_members').filter(function (m) { return m.teamId === teamId && m.status === M_STATUS.JOINED; });
}

/** 同じ開催日の大会で、そのメンバーが「参加」している所属行（あれば） */
function joinedOnDate_(db, date, uid) {
  var tByDate = {};
  db.all('tournaments').forEach(function (t) { if (t.date === date) tByDate[t.id] = true; });
  var teams = {};
  db.all('teams').forEach(function (tm) { teams[tm.id] = tm; });
  var rows = db.all('team_members');
  for (var i = 0; i < rows.length; i++) {
    var m = rows[i];
    if (m.userId === uid && m.status === M_STATUS.JOINED && tByDate[m.tournamentId]) {
      var team = teams[m.teamId];
      if (team && team.status !== TEAM_STATUS.CANCEL) return m;
    }
  }
  return null;
}

function joinedInTournament_(db, tid, uid) {
  var teams = {};
  db.all('teams').forEach(function (tm) { teams[tm.id] = tm; });
  var rows = db.all('team_members');
  for (var i = 0; i < rows.length; i++) {
    var m = rows[i];
    if (m.tournamentId === tid && m.userId === uid && m.status === M_STATUS.JOINED) {
      var team = teams[m.teamId];
      if (team && team.status !== TEAM_STATUS.CANCEL) return { member: m, team: team };
    }
  }
  return null;
}

function upsertEntry_(db, t, user, intent, comment) {
  var e = entryOf_(db, t.id, user.id);
  var patch = { intent: intent, updatedAt: db.now(), userName: user.name };
  if (comment !== undefined && comment !== null) patch.comment = String(comment).slice(0, 100);
  if (e) {
    db.update('entries', e.id, patch);
  } else {
    patch.id = db.newId('E');
    patch.tournamentId = t.id;
    patch.userId = user.id;
    if (patch.comment === undefined) patch.comment = '';
    db.insert('entries', patch);
  }
}

/** 同じ開催日の別大会に「出る」と答えているか（警告用） */
function sameDayWarning_(db, t, uid) {
  var others = db.all('tournaments').filter(function (o) { return o.id !== t.id && o.date === t.date && o.status !== T_STATUS.DONE; });
  var names = [];
  others.forEach(function (o) {
    var e = entryOf_(db, o.id, uid);
    if (e && e.intent === INTENT.YES) names.push(o.name);
  });
  return names.length ? '同じ日（' + t.date + '）の「' + names.join('」「') + '」にも「出る」と回答しています。' : '';
}

// ───────────── 大会のリンクと成績 ─────────────

/** 入力された文字を1行に整える。先頭の「=」はスプレッドシートで数式になるので取る */
function cleanText_(s, max) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001f]+/g, ' ').trim().replace(/^[=\s]+/, '').slice(0, max);
}

/** シートの「リンク」欄（1行に1つ「名前 URL」）を読む。http(s) 以外は無視する */
function parseLinks_(text) {
  var out = [];
  String(text || '').split(/\n/).forEach(function (line) {
    var m = line.trim().match(/^(.*?)\s*(https?:\/\/\S+)$/i);
    if (m && out.length < MAX_LINKS) out.push({ name: m[1], url: m[2] });
  });
  return out;
}

/** 画面から来たリンクを確かめて、シートに入れる形にする */
function linksText_(links) {
  var rows = (links || []).map(function (l) {
    return { name: cleanText_(l && l.name, 30), url: String(l && l.url || '').trim() };
  }).filter(function (l) { return l.name || l.url; });
  if (rows.length > MAX_LINKS) fail_('リンクは' + MAX_LINKS + 'つまでです。');
  return rows.map(function (l) {
    if (!l.url) fail_('リンク「' + l.name + '」のURLを入れてください。');
    if (!/^https?:\/\/[^\s\/]+\S*$/i.test(l.url)) fail_('リンクは「https://」から始まるURLを貼ってください。');
    if (l.url.length > 1000) fail_('リンクのURLが長すぎます。');
    if (/https?:\/\//i.test(l.name)) fail_('リンクの名前の欄にURLが入っています。URLは右の欄に入れてください。');
    return (l.name ? l.name + ' ' : '') + l.url;
  }).join('\n');
}

function today_(db) { return String(db.now()).slice(0, 10); }

/** 開催日を過ぎたか、「終了」にした大会 */
function isPast_(db, t) { return t.status === T_STATUS.DONE || (!!t.date && t.date < today_(db)); }

function confirmedTeams_(db, tid) {
  return db.all('teams').filter(function (tm) { return tm.tournamentId === tid && tm.status === TEAM_STATUS.DONE; });
}

/** 成績を入れられるのは、確定チームで出た人・大会を登録した人・管理者 */
function canRecord_(db, actor, t) {
  if (!actor) return false;
  if (canManageTournament_(actor, t)) return true;
  return confirmedTeams_(db, t.id).some(function (tm) { return isMemberOf_(db, tm.id, actor.id); });
}

/** 開催日の当日から入れられる */
function recordStarted_(db, t) { return t.status === T_STATUS.DONE || (!!t.date && t.date <= today_(db)); }

/** 画面に出す成績。確定チームごとに1件で、よい成績から並べる（まだ入っていないチームは最後） */
function recordView_(db, t, me) {
  var byTeam = {};
  db.all('results').forEach(function (r) { if (r.tournamentId === t.id && r.grade) byTeam[r.teamId] = r; });
  var userById = {};
  db.all('users').forEach(function (u) { userById[u.id] = u; });
  var sortKey = function (x) {
    if (!x.grade) return 99999;
    var byGrade = GRADE_RANK[x.grade] || GRADE_SORT[x.grade] || 10000;
    // 中位・下位は、上位（本戦）の成績の後、予選敗退の前に並べる。順位は大会全体の数字なので、その中では成績の順
    if (x.bracket) return 19.1 + BRACKETS.indexOf(x.bracket) * 0.2 + (x.grade === 'その他' && Number(x.rank) || byGrade) / 100000;
    return Number(x.rank) || byGrade;
  };
  var teams = confirmedTeams_(db, t.id).map(function (tm) {
    var r = byTeam[tm.id] || {};
    var people = joinedMembers_(db, tm.id).map(function (m) {
      if (isGuest_(m)) return { id: '', name: m.userName };
      return { id: m.userId, name: userById[m.userId] ? userById[m.userId].name : m.userName };
    });
    var members = people.map(function (p) { return p.id ? p.name : p.name + '（サークル外）'; });
    return { id: tm.id, label: tm.name || members.join('・'), named: !!tm.name, name: tm.name, members: members, people: people, tm: tm, grade: r.grade || '', rank: r.rank || '', note: r.note || '', bracket: r.bracket || '' };
  });
  var past = isPast_(db, t), archive = past && isArchive_(db, t);
  teams.forEach(function (x) {
    x.order = sortKey(x);
    var late = past && (archive || isLateTeam_(t, x.tm)); // 大会のあとに記録したチーム
    x.mine = !!me && x.people.some(function (p) { return p.id === me.id; });
    x.canEdit = late && !!me && (x.mine || canManageTournament_(me, t));
    delete x.tm;
  });
  teams.sort(function (a, b) { return sortKey(a) - sortKey(b) || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0); });
  var missing = teams.filter(function (x) { return !x.grade; }).length;
  return {
    teams: teams, missing: missing, recorded: teams.length - missing, archive: archive,
    openTeams: t.status === T_STATUS.DONE ? 0 : db.all('teams').filter(function (tm) { return tm.tournamentId === t.id && tm.status === TEAM_STATUS.OPEN; }).length,
    teamCount: t.teamCount || '', canRecord: recordStarted_(db, t) && canRecord_(db, me, t)
  };
}

function countUnit_(t) { return t.format === FORMAT.SOLO ? '人' : t.format === FORMAT.PAIR ? 'ペア' : 'チーム'; }

/** 1以上の整数か空文字にそろえる（全角数字も読む） */
function wholeNumber_(v, label, max) {
  var s = String(v == null ? '' : v).replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).trim();
  if (s === '') return '';
  if (!/^\d+$/.test(s) || Number(s) < 1 || Number(s) > max) fail_(label + 'は1〜' + max + 'の数字で入れてください。');
  return String(Number(s));
}

function countName_(t) { return t.format === FORMAT.SOLO ? '参加人数' : '参加' + countUnit_(t) + '数'; }

/** 1チーム分の成績を確かめて整える */
function resultFields_(r, label) {
  var grade = String(r.grade || ''), note = cleanText_(r.note, 100);
  var rank = wholeNumber_(r.rank, '「' + label + '」の順位', 9999);
  if (grade && GRADES.indexOf(grade) < 0) fail_('成績の種類が正しくありません。');
  if (!grade && (rank || note)) fail_('「' + label + '」の成績を選んでください。');
  var bracket = r.bracket === undefined ? undefined : String(r.bracket || ''); // 前の版の画面からは届かない
  if (bracket && BRACKETS.indexOf(bracket) < 0) fail_('トーナメントの種類が正しくありません。');
  if (!grade || NO_BRACKET.indexOf(grade) >= 0) bracket = '';
  if (fixedRank_(grade, bracket)) rank = String(fixedRank_(grade, bracket));
  return { grade: grade, rank: rank, note: note, bracket: bracket };
}

/** 参加チーム数と、サークルから出た数・順位が食い違っていないか。teams = [{ label, rank }] */
function checkCount_(t, count, teams) {
  if (!count) return;
  var unit = countUnit_(t);
  if (count < teams.length) fail_(countName_(t) + 'が、サークルから出た数（' + teams.length + unit + '）より少なくなっています。');
  teams.forEach(function (x) {
    if (Number(x.rank) > count) fail_('「' + x.label + '」の順位（' + x.rank + '位）が、' + countName_(t) + '（' + count + unit + '）より大きくなっています。');
  });
}

/** 成績を1行書く。変わっていなければ書かない */
function writeResult_(db, actor, tid, teamId, v, current) {
  var bracket = v.bracket === undefined ? current && current.bracket || '' : v.bracket;
  if (current && (current.bracket || '') === bracket && current.grade === v.grade && current.rank === v.rank && current.note === v.note) return;
  var row = { grade: v.grade, rank: v.rank, note: v.note, bracket: bracket, updatedBy: actor.id, updatedAt: db.now() };
  if (current) db.update('results', current.id, row);
  else if (v.grade) { row.id = db.newId('R'); row.tournamentId = tid; row.teamId = teamId; db.insert('results', row); }
}

/**
 * 「過去の大会を記録する」で入れた大会か。ボードで参加を募っていないので、終了していて回答が1件もない。
 * チームは必ず「出る」の回答と一緒に作られるため、ふつうに募集した大会とは混ざらない。
 */
function isArchive_(db, t) {
  return t.status === T_STATUS.DONE && !db.all('entries').some(function (e) { return e.tournamentId === t.id; });
}

/** 大会が終わったあとに足したチームか（ボードで募集したチームと違い、本人たちが直せる） */
function isLateTeam_(t, team) { return !!t.date && String(team.createdAt || '').slice(0, 10) > t.date; }

function canEditPastTeam_(db, actor, t, team) {
  if (!actor || !(isArchive_(db, t) || isLateTeam_(t, team))) return false;
  return canManageTournament_(actor, t) || isMemberOf_(db, team.id, actor.id);
}

/**
 * 終わった大会のチームをまとめて確かめる。list に入っていない今のチームは others として残す。
 * t = { id（新しい大会なら空）, format }
 */
function checkPastTeams_(db, t, list, removed) {
  var solo = t.format === FORMAT.SOLO, max = pastMax_(t), unitName = countUnit_(t);
  var skip = {}, seenUser = {}, seenName = {}, others = [], oldById = {}, rankOf = {};
  (list || []).forEach(function (x) { if (x.id) skip[x.id] = true; });
  (removed || []).forEach(function (id) { skip[id] = true; });
  if (t.id) {
    db.all('results').forEach(function (r) { if (r.tournamentId === t.id && r.grade) rankOf[r.teamId] = r.rank; });
    db.all('teams').forEach(function (tm) {
      if (tm.tournamentId !== t.id || tm.status === TEAM_STATUS.CANCEL) return;
      oldById[tm.id] = tm;
      if (skip[tm.id]) return;
      var label = teamLabel_(db, tm), members = joinedMembers_(db, tm.id);
      members.forEach(function (m) { if (!isGuest_(m)) seenUser[m.userId] = 'もう「' + label + '」に入っています。'; });
      if (!solo && tm.name) seenName[tm.name] = true;
      if (tm.status === TEAM_STATUS.DONE) others.push({ label: label, rank: rankOf[tm.id] || '', size: members.length });
    });
  }
  var teams = (list || []).map(function (x, i) {
    var pos = list.length > 1 ? (i + 1) + (solo ? '人目' : unitName + '目') + 'の' : '';
    var people = (x.members || []).map(function (uid) {
      var u = findById_(db, 'users', uid);
      if (!u) fail_('メンバーが見つかりません。画面を最新にしてからやり直してください。');
      if (seenUser[uid]) fail_(u.name + 'さんは' + seenUser[uid]);
      seenUser[uid] = '2回入っています。';
      return { userId: u.id, userName: u.name, guest: '' };
    });
    var guestSeen = {};
    (x.guests || []).forEach(function (g) {
      var name = cleanText_(g, 100);
      if (!name) return;
      if (name.length > 20) fail_('名前は20文字までにしてください。');
      if (guestSeen[normName_(name)]) fail_('「' + name + '」さんが2回入っています。');
      guestSeen[normName_(name)] = true;
      people.push({ userId: '', userName: name, guest: 'TRUE' });
    });
    if (!people.length) fail_(pos + (solo ? '名前' : 'メンバー') + 'を入れてください。');
    if (people.length > max) fail_(pos + '人数が多すぎます（' + max + '人まで）。');
    var teamName = solo ? people[0].userName : cleanText_(x.name, 100);
    if (teamName.length > 30) fail_('チーム名は30文字までにしてください。');
    if (!solo && teamName) {
      if (seenName[teamName]) fail_('「' + teamName + '」という名前の' + unitName + 'がもうあります。');
      seenName[teamName] = true;
    }
    var label = teamName || people.map(function (p) { return p.userName; }).join('・');
    return { id: x.id, name: teamName, label: label, people: people, result: resultFields_(x, label) };
  });
  return { teams: teams, others: others, oldById: oldById };
}

/** checkPastTeams_ を通った1チームを書き込む。変わっていない行は書かない */
function writePastTeam_(db, actor, tid, x, was) {
  var teamId;
  if (was) {
    teamId = was.id;
    if (was.name !== x.name) db.update('teams', teamId, { name: x.name });
  } else {
    teamId = pickId_(db, 'teams', x.id, 'TM');
    db.insert('teams', { id: teamId, tournamentId: tid, name: x.name, leaderId: x.people[0].userId, status: TEAM_STATUS.DONE, createdAt: db.now(), confirmedAt: db.now() });
  }
  var key = function (p) { return isGuest_(p) ? 'g:' + normName_(p.userName) : 'u:' + p.userId; };
  var want = {}, have = {};
  x.people.forEach(function (p) { want[key(p)] = true; });
  joinedMembers_(db, teamId).forEach(function (m) {
    if (want[key(m)]) have[key(m)] = true;
    else db.update('team_members', m.id, { status: M_STATUS.LEFT });
  });
  x.people.forEach(function (p) {
    if (!have[key(p)]) db.insert('team_members', { id: db.newId('M'), teamId: teamId, tournamentId: tid, userId: p.userId, userName: p.userName, status: M_STATUS.JOINED, createdAt: db.now(), guest: p.guest });
  });
  var current = null;
  db.all('results').forEach(function (r) { if (r.teamId === teamId) current = r; });
  writeResult_(db, actor, tid, teamId, x.result, current);
  return teamId;
}

/**
 * アプリを使う前の大会を、チーム・メンバー・成績ごとまとめて記録する。同じIDの記録があれば、その内容に直す。
 * （通信が切れて同じ内容がもう一度届いても、二重にならない）
 * data = { id, name, date, format, venue, organizer, teamCount, links, teams: [{ id, name, members: [メンバーID], guests: [名前], grade, bracket, rank, note }], removed: [チームID] }
 * 直すときは、変えたチームだけを teams に、消したチームを removed に入れる。どちらにもないチームはそのまま残す
 * （直している間にほかの人が足したチームを消さないため）。
 */
function apiSavePastRecord(db, actorId, data) {
  var actor = requireUser_(db, actorId);
  data = data || {};
  var old = data.id ? findById_(db, 'tournaments', data.id) : null;
  if (old) {
    if (!canManageTournament_(actor, old)) fail_('この記録を直せるのは、登録した人と管理者だけです。');
    if (!isArchive_(db, old)) fail_('この大会はここでは直せません。大会のページから直してください。');
  }

  // 先に全部確かめてから書き込む
  var c = checkPastTeams_(db, { id: old ? old.id : '', format: data.format }, data.teams, data.removed);
  var sizes = c.teams.map(function (x) { return x.people.length; }).concat(c.others.map(function (x) { return x.size; }));
  // チームがまだ1つもない大会（管理者がまとめて追加したもの）は、チームなしのまま内容だけ直せる
  if (!sizes.length && (!old || (data.removed || []).length)) fail_('出た' + countUnit_(data) + 'を1つ以上入れてください。');
  if (!sizes.length) sizes = [1, pastMax_(data)];
  if (data.format === FORMAT.SOLO && c.teams.length + c.others.length && Math.max.apply(null, sizes) > 1) fail_('2人以上のチームがあるので、個人戦にはできません。');
  if (data.format === FORMAT.PAIR && Math.max.apply(null, sizes) > 2) fail_('3人以上のチームがあるので、ペア戦にはできません。');
  var f = tournamentFields_({
    name: cleanText_(data.name, 100), date: data.date, format: data.format, venue: cleanText_(data.venue, 60), organizer: cleanText_(data.organizer, 60),
    links: data.links || [], min: Math.min.apply(null, sizes), max: Math.max.apply(null, sizes)
  });
  if (f.date > today_(db)) fail_('過去の大会の記録なので、開催日は今日までの日にしてください。これからの大会は「大会を登録」から入れてください。');
  if (sameTournament_(db, f, old ? old.id : '')) fail_('同じ日に「' + f.name + '」がもうあります。その大会のページから、自分のチームを足してください。');
  f.teamCount = wholeNumber_(data.teamCount, countName_(f), 9999);
  checkCount_(f, Number(f.teamCount), c.others.concat(c.teams.map(function (x) { return { label: x.label, rank: x.result.rank }; })));

  var tid = old ? old.id : pickId_(db, 'tournaments', data.id, 'T');
  if (old) db.update('tournaments', tid, f);
  else {
    f.id = tid; f.status = T_STATUS.DONE; f.createdAt = db.now(); f.createdBy = actor.id;
    db.insert('tournaments', f);
  }
  c.teams.forEach(function (x) { writePastTeam_(db, actor, tid, x, c.oldById[x.id]); });
  // 消されたチームは取消にする（行は消さない）
  (data.removed || []).forEach(function (id) { if (c.oldById[id]) db.update('teams', id, { status: TEAM_STATUS.CANCEL }); });
  log_(db, actor, old ? '過去の大会を修正' : '過去の大会を記録', f.name + '（' + f.date + '・' + f.format + '）' + c.teams.map(function (x) { return x.label; }).join('、'));
  return { tournamentId: tid };
}

/** 同じ日・同じ名前の大会がもうあるか */
function sameTournament_(db, f, exceptId) {
  return db.all('tournaments').some(function (t) {
    return t.status !== T_STATUS.CANCEL && t.date === f.date && normName_(t.name) === normName_(f.name) && t.id !== exceptId;
  });
}

var MAX_ADD = 50;

/**
 * 終わった大会をまとめて追加する（管理者だけ）。チームと成績は、出た人があとから入れる。
 * items = [{ id, name, date, format, teamCount }]
 * 追加できない大会があっても、ほかの大会は追加する。戻り値 = { added: [ID], failed: [{ id, error }] }
 */
function apiAddPastTournaments(db, actorId, items) {
  var actor = requireUser_(db, actorId);
  if (!isAdmin_(actor)) fail_('大会をまとめて追加できるのは、管理者だけです。');
  items = items || [];
  if (!items.length) fail_('大会を1つ以上入れてください。');
  if (items.length > MAX_ADD) fail_('一度に追加できるのは' + MAX_ADD + '大会までです。');
  var added = [], failed = [], names = [];
  items.forEach(function (x) {
    try {
      var was = x.id ? findById_(db, 'tournaments', x.id) : null;
      if (was && was.createdBy === actor.id) { added.push(x.id); return; } // 同じ内容がもう一度届いた
      var f = tournamentFields_({ name: cleanText_(x.name, 100), date: x.date, format: x.format, links: x.links || [], min: 1, max: 5 });
      if (f.date > today_(db)) fail_('開催日は今日までの日にしてください。');
      if (sameTournament_(db, f, '')) fail_('同じ日に「' + f.name + '」がもうあります。');
      f.teamCount = wholeNumber_(x.teamCount, countName_(f), 9999);
      f.id = pickId_(db, 'tournaments', x.id, 'T'); f.status = T_STATUS.DONE; f.createdAt = db.now(); f.createdBy = actor.id;
      db.insert('tournaments', f);
      added.push(x.id || f.id); names.push(f.name + '（' + f.date + '）');
    } catch (err) {
      if (!err || !err.isAppError) throw err;
      failed.push({ id: x.id, error: err.message });
    }
  });
  if (names.length) log_(db, actor, '過去の大会をまとめて追加', names.length + '大会：' + names.join('、'));
  return { added: added, failed: failed };
}

/**
 * すでにある終わった大会に、チームを1つ足す（誰でもできる）。同じIDのチームがあれば、その内容に直す（本人たち・大会を登録した人・管理者）。
 * data = { teamCount（変えたときだけ）, team: { id, name, members, guests, grade, bracket, rank, note } }
 */
function apiSavePastTeam(db, actorId, tid, data) {
  var actor = requireUser_(db, actorId);
  var t = requireTournament_(db, tid);
  var x = (data && data.team) || {};
  if (t.status === T_STATUS.CANCEL) fail_('取り消された大会には記録を足せません。');
  if (!isPast_(db, t)) fail_('記録を足せるのは、終わった大会だけです。');
  var was = x.id ? findById_(db, 'teams', x.id) : null;
  if (was) {
    if (was.tournamentId !== tid || was.status !== TEAM_STATUS.DONE) fail_('チームが見つかりません。画面を最新にしてからやり直してください。');
    if (!canEditPastTeam_(db, actor, t, was)) fail_('このチームを直せるのは、チームのメンバー・大会を登録した人・管理者だけです。');
  }
  var c = checkPastTeams_(db, t, [x], []);
  var patch = {};
  if (data.teamCount !== undefined) patch.teamCount = wholeNumber_(data.teamCount, countName_(t), 9999);
  var count = Number(patch.teamCount !== undefined ? patch.teamCount : t.teamCount) || 0;
  checkCount_(t, count, c.others.concat([{ label: c.teams[0].label, rank: c.teams[0].result.rank }]));

  var teamId = writePastTeam_(db, actor, tid, c.teams[0], was);
  if (patch.teamCount !== undefined) db.update('tournaments', tid, patch);
  log_(db, actor, was ? '過去のチームを修正' : '過去の大会にチームを追加', t.name + '：' + c.teams[0].label);
  return { teamId: teamId };
}

function pastMax_(t) { return t.format === FORMAT.SOLO ? 1 : t.format === FORMAT.PAIR ? 2 : 5; }

/**
 * 大会のリンクを1つ足す。メンバーなら誰でも足せる（消す・直すのは、今までどおり大会や成績を直せる人だけ）。
 * 同じURLがもうあれば増やさない。名前のないリンクには、誰でも名前を付けられる。
 */
function apiAddLink(db, actorId, tid, link) {
  var actor = requireUser_(db, actorId);
  var t = requireTournament_(db, tid);
  if (t.status === T_STATUS.CANCEL) fail_('取り消された大会にはリンクを足せません。');
  var one = parseLinks_(linksText_([link || {}]))[0];
  if (!one) fail_('リンクのURLを入れてください。');
  var links = parseLinks_(t.links), same = links.filter(function (l) { return l.url === one.url; })[0];
  if (same) {
    if (!one.name || same.name === one.name) return {};
    if (same.name && !canRecord_(db, actor, t)) fail_('このリンクは、もう「' + same.name + '」という名前で入っています。');
    same.name = one.name;
  } else {
    if (links.length >= MAX_LINKS) fail_('リンクは' + MAX_LINKS + 'つまでです。');
    links.push(one);
  }
  db.update('tournaments', tid, { links: linksText_(links) });
  log_(db, actor, 'リンクを追加', t.name + '：' + (one.name ? one.name + ' ' : '') + one.url);
  return {};
}

/**
 * 成績を保存する。data = { teamCount, links: [{name, url}], results: [{teamId, grade, bracket, rank, note}] }
 * 渡されなかった項目とチームはそのまま残す（同時に入力した人の内容を消さないため）。成績を空にして渡すと取り消し。
 */
function apiSaveResults(db, actorId, tid, data) {
  var actor = requireUser_(db, actorId);
  var t = requireTournament_(db, tid);
  data = data || {};
  if (t.status === T_STATUS.CANCEL) fail_('取り消された大会には成績を入れられません。');
  if (!canRecord_(db, actor, t)) fail_('成績を入れられるのは、この大会に出た人・大会を登録した人・管理者だけです。');
  if (!recordStarted_(db, t)) fail_('成績は開催日の当日から入れられます。');

  var teams = confirmedTeams_(db, tid), teamById = {}, current = {};
  teams.forEach(function (tm) { teamById[tm.id] = tm; });
  db.all('results').forEach(function (r) { if (r.tournamentId === tid) current[r.teamId] = r; });

  // 先に全部確かめてから書き込む
  var patch = {};
  if (data.teamCount !== undefined) patch.teamCount = wholeNumber_(data.teamCount, countName_(t), 9999);
  if (data.links !== undefined) patch.links = linksText_(data.links);
  var count = Number(patch.teamCount !== undefined ? patch.teamCount : t.teamCount) || 0;

  var after = {}, writes = [];
  teams.forEach(function (tm) { var c = current[tm.id]; after[tm.id] = { grade: c ? c.grade : '', rank: c ? c.rank : '' }; });
  (data.results || []).forEach(function (r) {
    var tm = teamById[r.teamId];
    if (!tm) fail_('成績を入れられるのは、確定したチームだけです。画面を最新にしてからやり直してください。');
    var label = teamLabel_(db, tm);
    var v = resultFields_(r, label);
    after[tm.id] = v;
    writes.push({ teamId: tm.id, label: label, grade: v.grade, rank: v.rank, note: v.note, bracket: v.bracket });
  });
  checkCount_(t, count, teams.map(function (tm) { return { label: teamLabel_(db, tm), rank: after[tm.id].rank }; }));

  writes.forEach(function (w) { writeResult_(db, actor, tid, w.teamId, w, current[w.teamId]); });

  // 全チームの成績がそろい、募集中のチームも残っていなければ「終了」にする（メンバーが固定される）
  var hasOpen = db.all('teams').some(function (tm) { return tm.tournamentId === tid && tm.status === TEAM_STATUS.OPEN; });
  var complete = teams.length > 0 && !hasOpen && teams.every(function (tm) { return after[tm.id].grade; });
  var ended = complete && t.status !== T_STATUS.DONE;
  if (ended) patch.status = T_STATUS.DONE;
  if (Object.keys(patch).length) db.update('tournaments', tid, patch);
  log_(db, actor, '成績を記録', t.name + '：' + (writes.map(function (w) { return w.label + ' ' + (w.bracket ? w.bracket + 'トーナメント ' : '') + (w.grade || '（取り消し）') + (w.rank ? ' ' + w.rank + '位' : ''); }).join('、') || '参加数・リンク'));
  return { ended: ended };
}

// ───────────── 読み取り ─────────────

function apiBootstrap(db, userId) {
  var users = activeUsers_(db).map(function (u) { return { id: u.id, name: u.name, isAdmin: u.role === ROLE.ADMIN }; });
  var me = userId ? findById_(db, 'users', userId) : null;
  var entries = db.all('entries');
  var activeCount = users.length;
  var isActive = {}, liveTeam = {}, inTeam = {};
  users.forEach(function (u) { isActive[u.id] = true; });
  db.all('teams').forEach(function (tm) { if (tm.status !== TEAM_STATUS.CANCEL) liveTeam[tm.id] = true; });
  db.all('team_members').forEach(function (m) { if (m.status === M_STATUS.JOINED && liveTeam[m.teamId] && !isGuest_(m)) inTeam[m.tournamentId + '|' + m.userId] = true; });
  var tournaments = db.all('tournaments').filter(function (t) { return t.id && t.status !== T_STATUS.CANCEL; }).map(function (t) {
    var yes = 0, seeking = 0, answered = 0, myIntent = '';
    entries.forEach(function (e) {
      if (e.tournamentId !== t.id) return;
      answered++;
      if (e.intent === INTENT.YES) yes++;
      // 大会ページの「探し中」と同じ数え方（「出る」か「検討中」と答えて、まだチームに入っていない人）
      if ((e.intent === INTENT.YES || e.intent === INTENT.MAYBE) && isActive[e.userId] && !inTeam[t.id + '|' + e.userId]) seeking++;
      if (me && e.userId === me.id) myIntent = e.intent;
    });
    var myTeam = me ? joinedInTournament_(db, t.id, me.id) : null;
    return {
      id: t.id, name: t.name, date: t.date, venue: t.venue, organizer: t.organizer, format: t.format,
      status: t.status, answerDeadline: t.answerDeadline, teamDeadline: t.teamDeadline,
      createdBy: t.createdBy || '', yes: yes, seeking: t.format === FORMAT.SOLO ? 0 : seeking, unanswered: Math.max(0, activeCount - answered), myIntent: myIntent,
      myTeam: myTeam ? { name: teamLabel_(db, myTeam.team), status: myTeam.team.status } : null,
      isPast: isPast_(db, t), links: parseLinks_(t.links), record: isPast_(db, t) ? recordView_(db, t, me) : null
    };
  });
  tournaments.sort(function (a, b) {
    var da = a.status === T_STATUS.DONE ? 1 : 0, dbb = b.status === T_STATUS.DONE ? 1 : 0;
    if (da !== dbb) return da - dbb;
    return da ? (a.date < b.date ? 1 : -1) : (a.date < b.date ? -1 : 1);
  });
  var meOk = me && isTrue_(me.active);
  // 管理者には、本人が自分で登録してまだ確認していない人を見せる
  var pendingUsers = meOk && me.role === ROLE.ADMIN ? activeUsers_(db).filter(function (u) { return isTrue_(u.selfRegistered) && !isTrue_(u.checked); })
    .map(function (u) { return { id: u.id, name: u.name, createdAt: u.createdAt }; }) : [];
  return { users: users, tournaments: tournaments, pendingUsers: pendingUsers, invites: meOk ? invitesFor_(db, me, '') : [], me: meOk ? { id: me.id, name: me.name, isAdmin: me.role === ROLE.ADMIN } : null };
}

function apiBoard(db, tid, userId) {
  var t = requireTournament_(db, tid);
  var users = activeUsers_(db);
  var userById = {};
  db.all('users').forEach(function (u) { userById[u.id] = u; });
  var entries = db.all('entries').filter(function (e) { return e.tournamentId === tid; });
  var entryByUser = {};
  entries.forEach(function (e) { entryByUser[e.userId] = e; });

  var teams = db.all('teams').filter(function (tm) { return tm.tournamentId === tid && tm.status !== TEAM_STATUS.CANCEL; });
  var inTeam = {};
  var teamViews = teams.map(function (tm) {
    var members = joinedMembers_(db, tm.id).map(function (m) {
      if (isGuest_(m)) return { id: m.id, name: m.userName, guest: true }; // サークル外の人は所属行のIDで扱う
      inTeam[m.userId] = tm.id;
      var u = userById[m.userId];
      return { id: m.userId, name: u ? u.name : m.userName };
    });
    var leader = userById[tm.leaderId];
    // 招待の状況は、そのチームのメンバーにだけ見せる
    var mine = !!userId && members.some(function (m) { return !m.guest && m.id === userId; });
    return {
      id: tm.id, name: tm.name, label: tm.name || members.map(function (m) { return m.name; }).join('・'), status: tm.status, leaderId: tm.leaderId, leaderName: leader ? leader.name : '',
      invites: mine ? teamInvites_(db, tm) : [],
      members: members, count: members.length, need: Math.max(0, t.min - members.length), room: Math.max(0, t.max - members.length)
    };
  });
  teamViews.sort(function (a, b) {
    if (a.status !== b.status) return a.status === TEAM_STATUS.DONE ? -1 : 1;
    return a.name < b.name ? -1 : 1;
  });

  var groups = { seeking: [], maybe: [], no: [], unanswered: [] };
  users.forEach(function (u) {
    var e = entryByUser[u.id];
    var view = { id: u.id, name: u.name, comment: e ? e.comment : '' };
    if (!e) groups.unanswered.push(view);
    else if (e.intent === INTENT.YES) { if (!inTeam[u.id]) groups.seeking.push(view); }
    else if (e.intent === INTENT.MAYBE) groups.maybe.push(view);
    else groups.no.push(view);
  });

  var yesCount = entries.filter(function (e) { return e.intent === INTENT.YES; }).length;
  var me = userId ? userById[userId] : null;
  var myEntry = me ? entryByUser[me.id] : null;
  return {
    tournament: {
      id: t.id, name: t.name, date: t.date, organizer: t.organizer, venue: t.venue, format: t.format,
      min: t.min, max: t.max, answerDeadline: t.answerDeadline, teamDeadline: t.teamDeadline, status: t.status,
      createdByName: userById[t.createdBy] ? userById[t.createdBy].name : '', canManage: canManageTournament_(me, t), archive: isArchive_(db, t), isPast: isPast_(db, t),
      links: parseLinks_(t.links)
    },
    record: recordView_(db, t, me),
    counts: {
      yes: yesCount, maybe: groups.maybe.length, no: groups.no.length, unanswered: groups.unanswered.length,
      confirmedTeams: teamViews.filter(function (x) { return x.status === TEAM_STATUS.DONE; }).length,
      seeking: groups.seeking.length + groups.maybe.filter(function (u) { return !inTeam[u.id]; }).length // 検討中の人も数える
    },
    teams: teamViews,
    groups: groups,
    me: me ? {
      id: me.id, isAdmin: isAdmin_(me), intent: myEntry ? myEntry.intent : '', comment: myEntry ? myEntry.comment : '',
      invites: invitesFor_(db, me, tid), endedInvites: inTeam[me.id] || (myEntry && myEntry.intent === INTENT.NO) ? [] : endedInvitesFor_(db, me, t),
      teamId: inTeam[me.id] || '', warning: sameDayWarning_(db, t, me.id)
    } : null
  };
}

// ───────────── 書き込み ─────────────

function apiSaveEntry(db, actorId, tid, intent, comment) {
  var actor = requireUser_(db, actorId);
  var t = requireTournament_(db, tid);
  requireOpen_(t, actor);
  if ([INTENT.YES, INTENT.MAYBE, INTENT.NO].indexOf(intent) < 0) fail_('回答の種類が正しくありません。');

  var current = joinedInTournament_(db, tid, actor.id);
  if (intent !== INTENT.YES && current) {
    if (t.format === FORMAT.SOLO) {
      db.update('team_members', current.member.id, { status: M_STATUS.LEFT });
      db.update('teams', current.team.id, { status: TEAM_STATUS.CANCEL });
    } else {
      fail_('「' + teamLabel_(db, current.team) + '」に所属しています。先にチームを抜けてから回答を変えてください。');
    }
  }

  var warning = intent === INTENT.YES ? sameDayWarning_(db, t, actor.id) : '';

  if (intent === INTENT.YES && t.format === FORMAT.SOLO && !current) {
    var clash = joinedOnDate_(db, t.date, actor.id);
    if (clash) fail_('同じ日の別の大会でチームに所属しています。');
    var teamId = db.newId('TM');
    db.insert('teams', { id: teamId, tournamentId: tid, name: actor.name, leaderId: actor.id, status: TEAM_STATUS.DONE, createdAt: db.now(), confirmedAt: db.now() });
    db.insert('team_members', { id: db.newId('M'), teamId: teamId, tournamentId: tid, userId: actor.id, userName: actor.name, status: M_STATUS.JOINED, createdAt: db.now() });
  }

  upsertEntry_(db, t, actor, intent, comment);
  // 「出ない」と答えたら、この大会で届いている招待も見送りにする
  if (intent === INTENT.NO) closeInvites_(db, function (v) { return v.userId === actor.id && v.tournamentId === tid; }, I_STATUS.DECLINED);
  log_(db, actor, '参加意思', t.name + '：' + intent + (comment ? '（' + comment + '）' : ''));
  return { warning: warning };
}

function apiCreateTeam(db, actorId, tid, name, wantedId) {
  var actor = requireUser_(db, actorId);
  var t = requireTournament_(db, tid);
  requireOpen_(t, actor);
  if (t.format === FORMAT.SOLO) fail_('個人戦ではチームを作りません。「出る」と答えれば確定です。');
  name = String(name || '').trim(); // チーム名は空でもよい（メンバー確定後に決めることが多いため）
  if (name.length > 30) fail_('チーム名は30文字までにしてください。');
  var dup = name && db.all('teams').some(function (tm) { return tm.tournamentId === tid && tm.status !== TEAM_STATUS.CANCEL && tm.name === name; });
  if (dup) fail_('同じ名前のチームがすでにあります。');
  if (joinedOnDate_(db, t.date, actor.id)) fail_('同じ日の大会ですでにチームに所属しています。');

  var e = entryOf_(db, tid, actor.id);
  if (!e || e.intent !== INTENT.YES) upsertEntry_(db, t, actor, INTENT.YES);

  var teamId = pickId_(db, 'teams', wantedId, 'TM');
  db.insert('teams', { id: teamId, tournamentId: tid, name: name, leaderId: actor.id, status: TEAM_STATUS.OPEN, createdAt: db.now(), confirmedAt: '' });
  db.insert('team_members', { id: db.newId('M'), teamId: teamId, tournamentId: tid, userId: actor.id, userName: actor.name, status: M_STATUS.JOINED, createdAt: db.now() });
  log_(db, actor, 'チーム作成', t.name + '：' + (name || '（名前未定）'));
  return { teamId: teamId };
}

/** チーム名が未定のときは「〇〇のチーム」と表示する */
function teamLabel_(db, team) {
  if (team.name) return team.name;
  return memberNames_(db, team.id) + '（名前未定）';
}

/** チーム名が未定のときの表示用：メンバー名を「・」でつなぐ */
function memberNames_(db, teamId) {
  return joinedMembers_(db, teamId).map(function (m) {
    var u = findById_(db, 'users', m.userId);
    return u ? u.name : m.userName;
  }).join('・') || '（メンバーなし）';
}

function isMemberOf_(db, teamId, userId) {
  return joinedMembers_(db, teamId).some(function (m) { return m.userId === userId; });
}

function requireTeamEditor_(db, actor, teamId) {
  var team = findById_(db, 'teams', teamId);
  if (!team || team.status === TEAM_STATUS.CANCEL) fail_('チームが見つかりません。');
  // リーダーは置かない。チームのメンバーなら誰でも編集できる
  if (!isMemberOf_(db, teamId, actor.id) && !isAdmin_(actor)) fail_('この操作はチームのメンバーか管理者だけができます。');
  return team;
}

function apiAddMember(db, actorId, teamId, userId) {
  var actor = requireUser_(db, actorId);
  var team = requireTeamEditor_(db, actor, teamId);
  var t = requireTournament_(db, team.tournamentId);
  requireOpen_(t, actor);
  if (team.status === TEAM_STATUS.DONE) fail_('確定済みのチームです。メンバーを変えるには、先に確定を解除してください。');
  var target = requireUser_(db, userId);
  var members = joinedMembers_(db, teamId);
  if (members.length >= t.max) fail_('このチームはもう最大人数（' + t.max + '人）です。');
  if (joinedOnDate_(db, t.date, target.id)) fail_(target.name + 'さんは同じ日の大会ですでにチームに所属しています。');

  var e = entryOf_(db, t.id, target.id);
  if (!e || e.intent !== INTENT.YES) upsertEntry_(db, t, target, INTENT.YES);
  db.insert('team_members', { id: db.newId('M'), teamId: teamId, tournamentId: t.id, userId: target.id, userName: target.name, status: M_STATUS.JOINED, createdAt: db.now() });
  settleJoined_(db, t, team, target.id);
  log_(db, actor, 'メンバー追加', t.name + '：' + teamLabel_(db, team) + ' に ' + target.name);
  return {};
}

// ───────────── 招待 ─────────────

/** 返事待ちの招待のうち、条件に合うものの状態を変える */
function closeInvites_(db, match, status) {
  db.all('invites').forEach(function (v) {
    if (v.status === I_STATUS.WAIT && match(v)) db.update('invites', v.id, { status: status, answeredAt: db.now() });
  });
}

function endTeamInvites_(db, teamId) { closeInvites_(db, function (v) { return v.teamId === teamId; }, I_STATUS.ENDED); }

function endInvitesIfFull_(db, t, teamId) { if (joinedMembers_(db, teamId).length >= t.max) endTeamInvites_(db, teamId); }

/** チームに入った人の招待を片づける。入ったチームのものは「参加」、同じ日のほかの招待は取り消す */
function settleJoined_(db, t, team, userId) {
  var sameDay = {};
  db.all('tournaments').forEach(function (o) { if (o.date === t.date) sameDay[o.id] = true; });
  closeInvites_(db, function (v) { return v.userId === userId && v.teamId === team.id; }, I_STATUS.JOINED);
  closeInvites_(db, function (v) { return v.userId === userId && sameDay[v.tournamentId]; }, I_STATUS.CANCEL);
  endInvitesIfFull_(db, t, team.id);
}

/** 招待のやりとりができるのは、受付中で、まだ終わっていない大会だけ */
function inviteOpen_(db, t) { return t.status === T_STATUS.OPEN && !isPast_(db, t); }

/** 募集中で、メンバーが本人だけのチームか（ほかのチームに参加するとき、自動で解散してよい） */
function isAloneIn_(db, teamId, userId) {
  var team = findById_(db, 'teams', teamId), members = joinedMembers_(db, teamId);
  return !!team && team.status === TEAM_STATUS.OPEN && members.length === 1 && members[0].userId === userId;
}

function inviterName_(db, v) {
  var u = findById_(db, 'users', v.invitedBy);
  return u ? u.name : '';
}

/** その人に届いている、返事のできる招待。tid が空なら全部の大会 */
function invitesFor_(db, me, tid) {
  return db.all('invites').filter(function (v) {
    return v.userId === me.id && v.status === I_STATUS.WAIT && (!tid || v.tournamentId === tid);
  }).map(function (v) {
    var t = findById_(db, 'tournaments', v.tournamentId), team = findById_(db, 'teams', v.teamId);
    if (!t || !team || team.status !== TEAM_STATUS.OPEN || !inviteOpen_(db, t)) return null;
    return {
      id: v.id, tournamentId: t.id, tournamentName: t.name, date: t.date, venue: t.venue, format: t.format,
      byName: inviterName_(db, v), teamName: team.name, members: joinedMembers_(db, team.id).map(function (m) { return m.userName; }), message: v.message
    };
  }).filter(Boolean).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
}

/** 返事をする前に募集が終わった招待（招待した人の名前） */
function endedInvitesFor_(db, me, t) {
  if (!inviteOpen_(db, t)) return [];
  var last = {};
  db.all('invites').forEach(function (v) { if (v.userId === me.id && v.tournamentId === t.id) last[v.teamId] = v; });
  return Object.keys(last).filter(function (k) { return last[k].status === I_STATUS.ENDED; }).map(function (k) { return inviterName_(db, last[k]); });
}

/** チームが出した招待のうち、返事待ちと見送り。同じ人を何度か招待したときは最後の1件 */
function teamInvites_(db, team) {
  var t = findById_(db, 'tournaments', team.tournamentId);
  if (team.status !== TEAM_STATUS.OPEN || !inviteOpen_(db, t)) return [];
  var last = {};
  db.all('invites').forEach(function (v) { if (v.teamId === team.id) last[v.userId] = v; });
  return Object.keys(last).map(function (k) { return last[k]; }).filter(function (v) {
    return (v.status === I_STATUS.WAIT || v.status === I_STATUS.DECLINED) && !isMemberOf_(db, team.id, v.userId);
  }).map(function (v) { return { id: v.id, name: v.userName, status: v.status, createdAt: v.createdAt }; });
}

/** チームに招待する。本人が「参加する」と返事をするまで、チームには入らない */
function apiInviteMember(db, actorId, teamId, userId, message, wantedId) {
  var actor = requireUser_(db, actorId);
  var team = findById_(db, 'teams', teamId);
  if (!team || team.status === TEAM_STATUS.CANCEL) fail_('チームが見つかりません。');
  if (!isMemberOf_(db, teamId, actor.id)) fail_('招待できるのは、チームのメンバーだけです。');
  var t = requireTournament_(db, team.tournamentId);
  if (!inviteOpen_(db, t)) fail_('この大会は受付が終わっているため、招待できません。');
  if (team.status === TEAM_STATUS.DONE) fail_('確定済みのチームです。招待するには、先に確定を解除してください。');
  if (joinedMembers_(db, teamId).length >= t.max) fail_('このチームはもう最大人数（' + t.max + '人）です。');
  var target = checkInvitee_(db, actor, t, teamId, userId);
  var id = pickId_(db, 'invites', wantedId, 'I');
  db.insert('invites', { id: id, tournamentId: t.id, teamId: teamId, userId: target.id, userName: target.name, invitedBy: actor.id, message: cleanText_(message, 50), status: I_STATUS.WAIT, createdAt: db.now(), answeredAt: '' });
  log_(db, actor, '招待', t.name + '：' + teamLabel_(db, team) + ' に ' + target.name);
  return { inviteId: id };
}

/** まだチームがない人が招待する。自分1人の募集中チームを作り、そこから招待する */
function apiInviteWithNewTeam(db, actorId, tid, userId, message, wantedTeamId, wantedId) {
  var actor = requireUser_(db, actorId);
  var t = requireTournament_(db, tid);
  if (t.format === FORMAT.SOLO) fail_('個人戦では招待できません。');
  if (!inviteOpen_(db, t)) fail_('この大会は受付が終わっているため、招待できません。');
  checkInvitee_(db, actor, t, '', userId); // 招待できない相手のときに、チームだけできてしまわないよう先に確かめる
  var teamId = apiCreateTeam(db, actorId, tid, '', wantedTeamId).teamId;
  return { teamId: teamId, inviteId: apiInviteMember(db, actorId, teamId, userId, message, wantedId).inviteId };
}

/** 招待してよい相手かを確かめる。teamId が空なら、これから自分1人のチームを作るところ */
function checkInvitee_(db, actor, t, teamId, userId) {
  var target = requireUser_(db, userId);
  if (target.id === actor.id) fail_('自分は招待できません。');
  if (teamId && isMemberOf_(db, teamId, target.id)) fail_(target.name + 'さんはもうこのチームにいます。');
  var e = entryOf_(db, t.id, target.id);
  if (e && e.intent === INTENT.NO) fail_(target.name + 'さんは「出ない」と回答しています。');
  var waiting = db.all('invites').filter(function (v) { return v.status === I_STATUS.WAIT; });
  if (teamId && waiting.some(function (v) { return v.teamId === teamId && v.userId === target.id; })) fail_(target.name + 'さんはもう招待しています。返事を待ってください。');
  var clash = joinedOnDate_(db, t.date, target.id);
  if (clash && !isAloneIn_(db, clash.teamId, target.id)) fail_(target.name + 'さんは同じ日の大会ですでにチームに所属しています。');
  // お互いに招待し合うと、どちらの返事を待つのか分からなくなる
  if (clash && (!teamId || isAloneIn_(db, teamId, actor.id)) && waiting.some(function (v) { return v.teamId === clash.teamId && v.userId === actor.id; })) {
    fail_(target.name + 'さんからも招待が届いています。届いている招待の「参加する」を押してください。');
  }
  return target;
}

function requireWaiting_(db, inviteId) {
  var v = findById_(db, 'invites', inviteId);
  if (!v) fail_('招待が見つかりません。画面を最新にしてください。');
  if (v.status === I_STATUS.ENDED) fail_('この招待は、募集が終わりました。');
  if (v.status === I_STATUS.CANCEL) fail_('この招待は取り消されました。');
  if (v.status !== I_STATUS.WAIT) fail_('この招待はもう返事が済んでいます。');
  return v;
}

/** 招待された本人が返事をする。ペア戦は、2人そろった時点で確定する */
function apiAnswerInvite(db, actorId, inviteId, accept) {
  var actor = requireUser_(db, actorId);
  var v = requireWaiting_(db, inviteId);
  if (v.userId !== actor.id) fail_('返事ができるのは、招待された本人だけです。');
  var t = requireTournament_(db, v.tournamentId);
  var team = findById_(db, 'teams', v.teamId);
  if (!accept) {
    db.update('invites', v.id, { status: I_STATUS.DECLINED, answeredAt: db.now() });
    log_(db, actor, '招待を見送る', t.name + '：' + (team ? teamLabel_(db, team) : ''));
    return {};
  }
  if (!inviteOpen_(db, t)) fail_('この大会は受付が終わっているため、参加できません。');
  if (!team || team.status !== TEAM_STATUS.OPEN || joinedMembers_(db, team.id).length >= t.max) fail_('この招待は、募集が終わりました。');
  var clash = joinedOnDate_(db, t.date, actor.id);
  if (clash) {
    if (!isAloneIn_(db, clash.teamId, actor.id)) fail_('同じ日の大会ですでにチームに所属しています。先に今のチームを抜けてください。');
    db.update('team_members', clash.id, { status: M_STATUS.LEFT });
    db.update('teams', clash.teamId, { status: TEAM_STATUS.CANCEL });
    endTeamInvites_(db, clash.teamId);
  }
  var e = entryOf_(db, t.id, actor.id);
  if (!e || e.intent !== INTENT.YES) upsertEntry_(db, t, actor, INTENT.YES);
  db.insert('team_members', { id: db.newId('M'), teamId: team.id, tournamentId: t.id, userId: actor.id, userName: actor.name, status: M_STATUS.JOINED, createdAt: db.now() });
  settleJoined_(db, t, team, actor.id);
  var confirmed = t.format === FORMAT.PAIR && joinedMembers_(db, team.id).length === t.max;
  if (confirmed) db.update('teams', team.id, { status: TEAM_STATUS.DONE, confirmedAt: db.now() });
  log_(db, actor, '招待に参加', t.name + '：' + teamLabel_(db, team) + (confirmed ? '（ペア確定）' : ''));
  return { confirmed: confirmed };
}

/** 返事が来る前の招待を取り消す（チームのメンバーなら誰でも） */
function apiCancelInvite(db, actorId, inviteId) {
  var actor = requireUser_(db, actorId);
  var v = requireWaiting_(db, inviteId);
  if (!isMemberOf_(db, v.teamId, actor.id)) fail_('取り消せるのは、チームのメンバーだけです。');
  db.update('invites', v.id, { status: I_STATUS.CANCEL, answeredAt: db.now() });
  log_(db, actor, '招待を取り消す', requireTournament_(db, v.tournamentId).name + '：' + v.userName);
  return {};
}

/** サークル外の人を名前だけでチームに入れる（メンバー登録はしない） */
function apiAddGuest(db, actorId, teamId, name, wantedId) {
  var actor = requireUser_(db, actorId);
  var team = requireTeamEditor_(db, actor, teamId);
  var t = requireTournament_(db, team.tournamentId);
  requireOpen_(t, actor);
  if (team.status === TEAM_STATUS.DONE) fail_('確定済みのチームです。メンバーを変えるには、先に確定を解除してください。');
  name = String(name || '').replace(/[\u0000-\u001f]/g, '').trim();
  if (!name) fail_('サークル外の人の名前を入れてください。');
  if (name.length > 20) fail_('名前は20文字までにしてください。');
  var members = joinedMembers_(db, teamId);
  if (members.length >= t.max) fail_('このチームはもう最大人数（' + t.max + '人）です。');
  if (members.some(function (m) { return isGuest_(m) && normName_(m.userName) === normName_(name); })) fail_('「' + name + '」さんはもうこのチームにいます。');
  var id = pickId_(db, 'team_members', wantedId, 'M');
  db.insert('team_members', { id: id, teamId: teamId, tournamentId: t.id, userId: '', userName: name, status: M_STATUS.JOINED, createdAt: db.now(), guest: 'TRUE' });
  endInvitesIfFull_(db, t, teamId);
  log_(db, actor, 'サークル外の人を追加', t.name + '：' + teamLabel_(db, team) + ' に ' + name + '（サークル外）');
  return { memberId: id };
}

function apiRemoveMember(db, actorId, teamId, userId) {
  var actor = requireUser_(db, actorId);
  var team = findById_(db, 'teams', teamId);
  if (!team || team.status === TEAM_STATUS.CANCEL) fail_('チームが見つかりません。');
  var isSelf = actorId === userId; // サークル外の人の行IDがメンバーIDと一致することはない
  if (!isSelf && !isMemberOf_(db, teamId, actor.id) && !isAdmin_(actor)) fail_('この操作はチームのメンバーか管理者だけができます。');
  var t = requireTournament_(db, team.tournamentId);
  requireOpen_(t, actor);
  if (team.status === TEAM_STATUS.DONE) fail_('確定済みのチームです。先に確定を解除してください。');

  var members = joinedMembers_(db, teamId);
  var row = null;
  // サークルのメンバーはメンバーID、サークル外の人は所属行のIDで指定する
  members.forEach(function (m) { if (isGuest_(m) ? m.id === userId : m.userId === userId) row = m; });
  if (!row) fail_('このメンバーはチームにいません。');
  var target = isGuest_(row) ? null : findById_(db, 'users', userId);
  var targetName = isGuest_(row) ? row.userName + '（サークル外）' : (target ? target.name : userId);

  var label = teamLabel_(db, team);
  var circleLeft = members.filter(function (m) { return m !== row && !isGuest_(m); }).length;
  if (circleLeft === 0) {
    // サークルのメンバーが誰もいなくなったらチームは取消にする（行は消さない）
    members.forEach(function (m) { db.update('team_members', m.id, { status: M_STATUS.LEFT }); });
    db.update('teams', team.id, { status: TEAM_STATUS.CANCEL });
    endTeamInvites_(db, team.id);
    log_(db, actor, 'チーム解散', t.name + '：' + label);
    return { disbanded: true };
  }
  db.update('team_members', row.id, { status: M_STATUS.LEFT });
  log_(db, actor, isSelf ? 'チームを抜ける' : 'メンバーを外す', t.name + '：' + label + ' から ' + targetName);
  return {};
}

function apiRenameTeam(db, actorId, teamId, name) {
  var actor = requireUser_(db, actorId);
  var team = requireTeamEditor_(db, actor, teamId);
  var t = requireTournament_(db, team.tournamentId);
  requireOpen_(t, actor);
  name = String(name || '').trim();
  if (!name) fail_('チーム名を入れてください。');
  if (name.length > 30) fail_('チーム名は30文字までにしてください。');
  db.update('teams', teamId, { name: name });
  log_(db, actor, 'チーム名変更', t.name + '：' + teamLabel_(db, team) + ' → ' + name);
  return {};
}

function apiSetTeamConfirmed(db, actorId, teamId, confirmed) {
  var actor = requireUser_(db, actorId);
  var team = requireTeamEditor_(db, actor, teamId);
  var t = requireTournament_(db, team.tournamentId);
  requireOpen_(t, actor);
  var n = joinedMembers_(db, teamId).length;
  if (confirmed) {
    if (n < t.min) fail_('あと' + (t.min - n) + '人そろうと確定できます（最小' + t.min + '人）。');
    if (n > t.max) fail_('最大人数（' + t.max + '人）を超えています。');
    db.update('teams', teamId, { status: TEAM_STATUS.DONE, confirmedAt: db.now() });
    endTeamInvites_(db, teamId);
    log_(db, actor, 'チーム確定', t.name + '：' + teamLabel_(db, team) + '（' + n + '人）');
  } else {
    db.update('teams', teamId, { status: TEAM_STATUS.OPEN, confirmedAt: '' });
    log_(db, actor, '確定解除', t.name + '：' + teamLabel_(db, team));
  }
  return {};
}

/** 大会の入力内容を確かめて、保存する形に整える */
function tournamentFields_(data) {
  data = data || {};
  var name = String(data.name || '').trim();
  var date = String(data.date || '').trim();
  if (!name) fail_('大会名を入れてください。');
  if (name.length > 60) fail_('大会名は60文字までにしてください。');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail_('開催日を入れてください。');
  var format = data.format;
  var min, max;
  if (format === FORMAT.SOLO) { min = 1; max = 1; }
  else if (format === FORMAT.PAIR) { min = 2; max = 2; }
  else if (format === FORMAT.TEAM) {
    min = Number(data.min); max = Number(data.max);
    if (!(min >= 1 && min <= 5 && max >= min && max <= 5)) fail_('人数は1〜5人で、最小 ≦ 最大にしてください。');
  } else fail_('形式を選んでください。');
  var f = {
    name: name, date: date, organizer: String(data.organizer || '').slice(0, 60), venue: String(data.venue || '').slice(0, 60),
    format: format, min: min, max: max, answerDeadline: String(data.answerDeadline || ''), teamDeadline: String(data.teamDeadline || '')
  };
  if (data.links !== undefined) f.links = linksText_(data.links);
  return f;
}

/** 大会の登録はメンバーなら誰でもできる */
function apiCreateTournament(db, actorId, data) {
  var actor = requireUser_(db, actorId);
  var f = tournamentFields_(data);
  var id = pickId_(db, 'tournaments', data && data.id, 'T');
  f.id = id; f.status = T_STATUS.OPEN; f.createdAt = db.now(); f.createdBy = actor.id;
  db.insert('tournaments', f);
  log_(db, actor, '大会登録', f.name + '（' + f.date + '・' + f.format + '）');
  return { tournamentId: id };
}

/** 大会の内容を直す（登録した本人と管理者） */
function apiUpdateTournament(db, actorId, tid, data) {
  var actor = requireUser_(db, actorId);
  var t = requireTournament_(db, tid);
  if (!canManageTournament_(actor, t)) fail_('大会を直せるのは、登録した人と管理者だけです。');
  var f = tournamentFields_(data);
  var hasTeams = db.all('teams').some(function (tm) { return tm.tournamentId === tid && tm.status !== TEAM_STATUS.CANCEL; });
  if (hasTeams && (f.format !== t.format || f.min !== t.min || f.max !== t.max)) {
    if (f.format !== t.format) fail_('もうチームがあるので、形式は変えられません。');
    var over = db.all('teams').some(function (tm) { return tm.tournamentId === tid && tm.status !== TEAM_STATUS.CANCEL && joinedMembers_(db, tm.id).length > f.max; });
    if (over) fail_('最大人数より多いチームがあるので、その人数にはできません。');
  }
  db.update('tournaments', tid, f);
  log_(db, actor, '大会を修正', f.name + '（' + f.date + '・' + f.format + '）');
  return {};
}

function apiSetTournamentStatus(db, actorId, tid, status) {
  var actor = requireUser_(db, actorId);
  var t = requireTournament_(db, tid);
  if (!canManageTournament_(actor, t)) fail_('大会の状態を変えられるのは、登録した人と管理者だけです。');
  if ([T_STATUS.OPEN, T_STATUS.CLOSED, T_STATUS.DONE, T_STATUS.CANCEL].indexOf(status) < 0) fail_('状態が正しくありません。');
  db.update('tournaments', tid, { status: status });
  log_(db, actor, '大会の状態', t.name + '：' + t.status + ' → ' + status);
  return {};
}

// ───────────── メンバーの自分で登録 ─────────────

function normName_(s) { return String(s || '').replace(/[\s　]+/g, '').toLowerCase(); }

/** 名前選択の画面から、本人が自分の名前を登録する。管理者があとで確認する */
function apiRegisterUser(db, name, wantedId) {
  name = String(name || '').replace(/[\u0000-\u001f]/g, '').trim();
  if (!name) fail_('名前を入れてください。');
  if (name.length > 20) fail_('名前は20文字までにしてください。');
  var dup = activeUsers_(db).some(function (u) { return normName_(u.name) === normName_(name); });
  if (dup) fail_('「' + name + '」はもう登録されています。一覧から選ぶか、見分けがつく名前（例：' + name + '（大））にしてください。');
  var id = pickId_(db, 'users', wantedId, 'U');
  var user = { id: id, name: name, role: ROLE.MEMBER, active: 'TRUE', createdAt: db.now(), selfRegistered: 'TRUE', checked: '' };
  db.insert('users', user);
  log_(db, user, '本人登録', name);
  return { userId: id };
}

/** 管理者が本人登録を確認する。ok=false なら無効にする（行は消さない） */
function apiReviewUser(db, actorId, userId, ok) {
  var actor = requireUser_(db, actorId);
  if (!isAdmin_(actor)) fail_('確認は管理者だけができます。');
  var u = findById_(db, 'users', userId);
  if (!u) fail_('メンバーが見つかりません。');
  if (ok) db.update('users', userId, { checked: 'TRUE' });
  else db.update('users', userId, { checked: 'TRUE', active: 'FALSE' });
  log_(db, actor, ok ? '本人登録を確認' : '本人登録を無効化', u.name);
  return {};
}

/** 初期データ（setup で入れるサンプル） */
function sampleData_(today) {
  function addDays(n) {
    var d = new Date(today.getTime() + n * 86400000);
    var mm = ('0' + (d.getMonth() + 1)).slice(-2), dd = ('0' + d.getDate()).slice(-2);
    return d.getFullYear() + '-' + mm + '-' + dd;
  }
  var names = ['あかさたな', '佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '山本', '中村', '小林', '加藤', '吉田', '山田', '佐々木', '松本', '井上'];
  var users = names.map(function (n, i) {
    return { id: 'U' + ('00' + (i + 1)).slice(-3), name: n, role: i < 2 ? ROLE.ADMIN : ROLE.MEMBER, active: true };
  });
  var tournaments = [
    { id: 'T001', name: '（サンプル）冬のモルック大会 チーム戦', date: addDays(24), organizer: '〇〇モルック協会', venue: '〇〇公園', format: FORMAT.TEAM, min: 3, max: 4, answerDeadline: addDays(10), teamDeadline: addDays(17), status: T_STATUS.OPEN },
    { id: 'T002', name: '（サンプル）ペアカップ', date: addDays(38), organizer: '△△クラブ', venue: '△△運動場', format: FORMAT.PAIR, min: 2, max: 2, answerDeadline: addDays(20), teamDeadline: addDays(30), status: T_STATUS.OPEN },
    { id: 'T003', name: '（サンプル）個人戦オープン', date: addDays(45), organizer: '□□市', venue: '□□体育館', format: FORMAT.SOLO, min: 1, max: 1, answerDeadline: addDays(30), teamDeadline: addDays(30), status: T_STATUS.OPEN }
  ];
  return { users: users, tournaments: tournaments };
}

function seedSample_(db, today) {
  var s = sampleData_(today);
  s.users.forEach(function (u) { db.insert('users', u); });
  s.tournaments.forEach(function (t) { t.createdAt = db.now(); db.insert('tournaments', t); });
  // チーム戦のボードに動きが見えるよう、いくつか回答とチームを入れておく
  apiSaveEntry(db, 'U003', 'T001', INTENT.YES, '');
  var a = apiCreateTeam(db, 'U003', 'T001', 'チーム鈴木').teamId;
  apiAddMember(db, 'U003', a, 'U004');
  apiAddMember(db, 'U003', a, 'U005');
  apiSetTeamConfirmed(db, 'U003', a, true);
  var b = apiCreateTeam(db, 'U006', 'T001', 'ピン倒し隊').teamId;
  apiAddMember(db, 'U006', b, 'U007');
  apiSaveEntry(db, 'U008', 'T001', INTENT.YES, '誰か誘ってください');
  apiSaveEntry(db, 'U009', 'T001', INTENT.YES, '');
  apiSaveEntry(db, 'U010', 'T001', INTENT.MAYBE, '仕事次第');
  apiSaveEntry(db, 'U011', 'T001', INTENT.NO, '');
  apiSaveEntry(db, 'U012', 'T002', INTENT.YES, '相方募集中');
}
