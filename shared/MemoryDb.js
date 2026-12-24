// デモ版・テスト用：スプレッドシートの代わりにメモリ（＋localStorage）を使う db
function MemoryDb(data) {
  this.t = data || {};
  var self = this;
  Object.keys(SCHEMA).forEach(function (k) { if (!self.t[k]) self.t[k] = []; });
  this.seq = 0;
}
MemoryDb.prototype.all = function (table) { return this.t[table]; };
MemoryDb.prototype.insert = function (table, obj) {
  var copy = {};
  for (var k in obj) copy[k] = obj[k] === undefined || obj[k] === null ? '' : String(obj[k]);
  this.t[table].push(copy); return copy;
};
MemoryDb.prototype.update = function (table, id, patch) {
  var row = this.t[table].filter(function (r) { return r.id === String(id); })[0];
  if (!row) throw new AppError('更新する行が見つかりません（' + id + '）。');
  for (var k in patch) row[k] = patch[k] === undefined || patch[k] === null ? '' : String(patch[k]);
};
MemoryDb.prototype.now = function () {
  var d = new Date(), p = function (n) { return ('0' + n).slice(-2); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
};
MemoryDb.prototype.newId = function (prefix) { return prefix + Date.now().toString(36).toUpperCase() + (++this.seq) + Math.random().toString(36).slice(2, 5).toUpperCase(); };

var DEMO_READ = { bootstrap: apiBootstrap, board: apiBoard, snapshot: apiSnapshot };
var DEMO_WRITE = {
  saveEntry: apiSaveEntry, createTeam: apiCreateTeam, addMember: apiAddMember, removeMember: apiRemoveMember,
  renameTeam: apiRenameTeam, setTeamConfirmed: apiSetTeamConfirmed,
  createTournament: apiCreateTournament, setTournamentStatus: apiSetTournamentStatus,
  registerUser: apiRegisterUser, reviewUser: apiReviewUser,
  updateTournament: apiUpdateTournament, addGuest: apiAddGuest, saveResults: apiSaveResults, savePastRecord: apiSavePastRecord,
  savePastTeam: apiSavePastTeam, addPastTournaments: apiAddPastTournaments, addLink: apiAddLink,
  inviteMember: apiInviteMember, inviteWithNewTeam: apiInviteWithNewTeam, answerInvite: apiAnswerInvite, cancelInvite: apiCancelInvite
};
function demoApi(db, name, args, ctx) {
  ctx = ctx || {};
  try {
    var fn = DEMO_READ[name] || DEMO_WRITE[name];
    if (!fn) throw new AppError('不明な操作です：' + name);
    var data = fn.apply(null, [db].concat(args || []));
    var out = { ok: true, data: data };
    if (DEMO_WRITE[name] && ctx.tid) out.board = apiBoard(db, ctx.tid, ctx.userId);
    if (DEMO_WRITE[name] && !ctx.tid && !ctx.snap) out.bootstrap = apiBootstrap(db, ctx.userId);
    if (DEMO_WRITE[name] && ctx.snap) out.snapshot = apiSnapshot(db);
    return JSON.parse(JSON.stringify(out));
  } catch (err) {
    if (err && err.isAppError) return ctx.snap ? { ok: false, error: err.message, snapshot: JSON.parse(JSON.stringify(apiSnapshot(db))) } : { ok: false, error: err.message };
    return { ok: false, error: 'エラーが起きました：' + (err && err.message ? err.message : err) };
  }
}
