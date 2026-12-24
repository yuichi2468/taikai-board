/**
 * 大会ボード 試作版：スプレッドシートとの接続、Webアプリの入口
 */

var DATE_KEYS = { date: true, answerDeadline: true, teamDeadline: true };

/** スプレッドシートを表として読み書きする db。1回の呼び出しの中だけキャッシュします */
function SheetDb(ss) {
  this.ss = ss;
  this.cache = {};
  this.tz = ss.getSpreadsheetTimeZone() || 'Asia/Tokyo';
}

SheetDb.prototype.sheet_ = function (table) {
  var sh = this.ss.getSheetByName(SHEET_NAMES[table]);
  // 「成績」「招待」はあとから増えたシート。なければここで作る（初期設定をやり直さなくても動くように）
  if (!sh && (table === 'results' || table === 'invites')) sh = createSheet_(this.ss, table);
  if (!sh) throw new AppError('シート「' + SHEET_NAMES[table] + '」がありません。メニューの「大会ボード」→「初期設定」を実行してください。');
  return sh;
};

/** 見出しだけのシートを作る。同時に開いた人が先に作っていたら、それを使う */
function createSheet_(ss, table) {
  var name = SHEET_NAMES[table], sh;
  try { sh = ss.insertSheet(name, ss.getSheets().length); } catch (e) {
    sh = ss.getSheetByName(name);
    if (!sh) throw e;
  }
  if (sh.getLastRow() === 0) formatSheet_(sh, table);
  return sh;
}

function formatSheet_(sh, table) {
  var labels = SCHEMA[table].map(function (c) { return c[1]; });
  sh.getRange(1, 1, 1, labels.length).setValues([labels]).setFontWeight('bold').setBackground('#eef2f7');
  sh.setFrozenRows(1);
  sh.getRange(1, 1, sh.getMaxRows(), labels.length).setNumberFormat('@');
}

SheetDb.prototype.load_ = function (table) {
  if (this.cache[table]) return this.cache[table];
  var sh = this.sheet_(table);
  var values = sh.getDataRange().getDisplayValues();
  var header = values[0] || [];
  var labelToKey = {};
  SCHEMA[table].forEach(function (c) { labelToKey[c[1]] = c[0]; });
  // あとから増えた列がシートに無ければ、見出しを右端に足す
  var have = header.map(function (h) { return String(h).trim(); });
  var missing = SCHEMA[table].filter(function (c) { return have.indexOf(c[1]) < 0; }).map(function (c) { return c[1]; });
  if (missing.length && header.length) {
    sh.getRange(1, header.length + 1, 1, missing.length).setValues([missing]).setFontWeight('bold').setBackground('#eef2f7');
    sh.getRange(1, header.length + 1, sh.getMaxRows(), missing.length).setNumberFormat('@');
    header = header.concat(missing);
  }
  var cols = header.map(function (h) { return labelToKey[String(h).trim()] || null; });
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var obj = {}, empty = true;
    for (var c = 0; c < cols.length; c++) {
      if (!cols[c]) continue;
      var v = values[r][c] == null ? '' : String(values[r][c]).trim();
      if (v !== '') empty = false;
      if (DATE_KEYS[cols[c]]) v = normalizeDate_(v);
      obj[cols[c]] = v;
    }
    if (empty) continue;
    Object.defineProperty(obj, '_row', { value: r + 1, enumerable: false, writable: true });
    rows.push(obj);
  }
  this.cache[table] = { sheet: sh, cols: cols, rows: rows };
  return this.cache[table];
};

SheetDb.prototype.all = function (table) { return this.load_(table).rows; };

SheetDb.prototype.insert = function (table, obj) {
  if (table === 'log') return this.appendLog_(obj);
  var t = this.load_(table);
  var line = t.cols.map(function (k) { return k && obj[k] !== undefined && obj[k] !== null ? String(obj[k]) : ''; });
  t.sheet.appendRow(line);
  var copy = {};
  for (var k in obj) copy[k] = obj[k] === undefined || obj[k] === null ? '' : String(obj[k]);
  Object.defineProperty(copy, '_row', { value: t.sheet.getLastRow(), enumerable: false, writable: true });
  t.rows.push(copy);
  return copy;
};

/** 操作記録は読み込まずに末尾へ足すだけにする（記録が何万行に増えても書き込みの速さが変わらないように） */
SheetDb.prototype.appendLog_ = function (obj) {
  var sh = this.sheet_('log');
  if (!this.logCols) {
    var labelToKey = {};
    SCHEMA.log.forEach(function (c) { labelToKey[c[1]] = c[0]; });
    this.logCols = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(function (h) { return labelToKey[String(h).trim()] || null; });
  }
  sh.appendRow(this.logCols.map(function (k) { return k && obj[k] !== undefined && obj[k] !== null ? String(obj[k]) : ''; }));
  return obj;
};

SheetDb.prototype.update = function (table, id, patch) {
  var t = this.load_(table);
  var row = null;
  for (var i = 0; i < t.rows.length; i++) if (String(t.rows[i].id) === String(id)) { row = t.rows[i]; break; }
  if (!row) throw new AppError('更新する行が見つかりません（' + id + '）。');
  for (var k in patch) row[k] = patch[k] === undefined || patch[k] === null ? '' : String(patch[k]);
  // 1行まとめて1回で書き込む（セルごとに書くより速い）
  var line = t.cols.map(function (key) { return key && row[key] !== undefined ? row[key] : ''; });
  t.sheet.getRange(row._row, 1, 1, line.length).setValues([line]);
};

SheetDb.prototype.now = function () { return Utilities.formatDate(new Date(), this.tz, 'yyyy-MM-dd HH:mm:ss'); };

SheetDb.prototype.newId = function (prefix) {
  return prefix + Utilities.formatDate(new Date(), this.tz, 'yyMMdd') + Utilities.getUuid().replace(/-/g, '').slice(0, 6).toUpperCase();
};

/** 「2027/1/5」なども「2027-01-05」にそろえる */
function normalizeDate_(v) {
  var m = String(v).match(/^(\d{4})[\/\-\.年](\d{1,2})[\/\-\.月](\d{1,2})/);
  if (!m) return v;
  return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
}

// ───────────── Webアプリ ─────────────

/**
 * GitHub Pages など外に置いた画面からの呼び出し口。
 * 本文は {"name": 操作名, "args": [...], "ctx": {...}} の JSON（text/plain で送られてくる）。
 */
function doPost(e) {
  var res;
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    res = api(String(body.name || ''), body.args || [], body.ctx || {});
  } catch (err) {
    res = { ok: false, error: '送られてきた内容を読めませんでした。' };
  }
  return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  var tpl = HtmlService.createTemplateFromFile('Index');
  var boot = { tid: String((e && e.parameter && e.parameter.t) || ''), appUrl: ScriptApp.getService().getUrl() || '' };
  // 最初の表示でもう1往復しないよう、全データを画面に埋め込んで渡す
  try { boot.snapshot = apiSnapshot(new SheetDb(SpreadsheetApp.getActive())); } catch (err) { boot.snapshot = null; }
  tpl.bootJson = JSON.stringify(boot).replace(/</g, '\\u003c');
  return tpl.evaluate()
    .setTitle('大会ボード')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

var READ_APIS = { bootstrap: apiBootstrap, board: apiBoard, snapshot: apiSnapshot };
var WRITE_APIS = {
  saveEntry: apiSaveEntry, createTeam: apiCreateTeam, addMember: apiAddMember, removeMember: apiRemoveMember,
  renameTeam: apiRenameTeam, setTeamConfirmed: apiSetTeamConfirmed,
  createTournament: apiCreateTournament, setTournamentStatus: apiSetTournamentStatus,
  registerUser: apiRegisterUser, reviewUser: apiReviewUser,
  updateTournament: apiUpdateTournament, addGuest: apiAddGuest, saveResults: apiSaveResults, savePastRecord: apiSavePastRecord,
  savePastTeam: apiSavePastTeam, addPastTournaments: apiAddPastTournaments, addLink: apiAddLink,
  inviteMember: apiInviteMember, inviteWithNewTeam: apiInviteWithNewTeam, answerInvite: apiAnswerInvite, cancelInvite: apiCancelInvite
};

/**
 * 画面からの呼び出しはすべてここを通ります。
 * ctx.tid と ctx.userId があれば、操作のあとの最新ボードも一緒に返します。
 */
function api(name, args, ctx) {
  args = args || [];
  ctx = ctx || {};
  var lock = null, db = null;
  try {
    var fn = READ_APIS[name] || WRITE_APIS[name];
    if (!fn) throw new AppError('不明な操作です：' + name);
    if (WRITE_APIS[name]) {
      lock = LockService.getScriptLock();
      if (!lock.tryLock(15000)) throw new AppError('混み合っています。少し待ってからもう一度押してください。');
    }
    db = new SheetDb(SpreadsheetApp.getActive());
    var data = fn.apply(null, [db].concat(args));
    var out = { ok: true, data: data };
    if (WRITE_APIS[name] && ctx.snap) out.snapshot = apiSnapshot(db);
    else if (WRITE_APIS[name] && ctx.tid) out.board = apiBoard(db, ctx.tid, ctx.userId);
    else if (WRITE_APIS[name]) out.bootstrap = apiBootstrap(db, ctx.userId);
    return JSON.parse(JSON.stringify(out));
  } catch (err) {
    if (err && err.isAppError) {
      var res = { ok: false, error: err.message };
      if (ctx.snap && db) { try { res.snapshot = JSON.parse(JSON.stringify(apiSnapshot(db))); } catch (e2) {} }
      return res;
    }
    console.error(err && err.stack ? err.stack : err);
    return { ok: false, error: 'エラーが起きました：' + (err && err.message ? err.message : err) };
  } finally {
    if (lock) lock.releaseLock();
  }
}

// ───────────── スプレッドシートのメニュー ─────────────

function onOpen() {
  SpreadsheetApp.getUi().createMenu('大会ボード')
    .addItem('初期設定（シートを作る）', 'setup')
    .addItem('大会データを空にする（メンバーは残す）', 'resetData')
    .addToUi();
}

/** シートを作り、空ならサンプルデータを入れます。何度実行しても既存データは消えません */
function setup() {
  var ss = SpreadsheetApp.getActive();
  var created = [];
  Object.keys(SCHEMA).forEach(function (table) {
    var name = SHEET_NAMES[table];
    var sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); created.push(name); }
    if (sh.getLastRow() === 0) formatSheet_(sh, table);
  });
  ['シート1', 'Sheet1'].forEach(function (n) {
    var s = ss.getSheetByName(n);
    if (s && s.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s);
  });
  var db = new SheetDb(ss);
  var seeded = false;
  if (db.all('users').length === 0 && db.all('tournaments').length === 0) {
    seedSample_(db, new Date());
    seeded = true;
  }
  var msg = '初期設定が終わりました。' + (seeded ? '\nサンプルのメンバー16人と大会3件を入れました。' : '\n既存データはそのままです。');
  console.log(msg);
  ss.toast(msg, '大会ボード', 10); // alert はエディタから実行すると返事待ちで止まるため、消える通知にする
}

/** 試したあと本番に切り替えるとき用。大会・参加意思・チーム・所属・成績・招待・操作記録の中身を消します */
function resetData() {
  var ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch (e) {}
  if (ui) {
    var res = ui.alert('大会データを空にします', '大会・参加意思・チーム・所属・成績・招待・操作記録の中身を消します（メンバーは残します）。元に戻せません。続けますか？', ui.ButtonSet.OK_CANCEL);
    if (res !== ui.Button.OK) return;
  }
  var ss = SpreadsheetApp.getActive();
  ['tournaments', 'entries', 'teams', 'team_members', 'results', 'invites', 'log'].forEach(function (table) {
    var sh = ss.getSheetByName(SHEET_NAMES[table]);
    if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getMaxColumns()).clearContent();
  });
  if (ui) ui.alert('空にしました。');
}
