const MAX_UGX = 9223372036854775807n;

// Only explicitly constructed public errors reach clients.
class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function malformed() {
  throw new ApiError(400, "INVALID_REQUEST", "Invalid request.");
}

function fields(body, required) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).length !== required.length ||
      !required.every((key) => Object.hasOwn(body, key))) malformed();
}

function uuid(value) {
  if (typeof value !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    malformed();
  }
  return value.toLowerCase();
}

function ugx(value, allowZero) {
  if (typeof value === "string" && /^(0|[1-9][0-9]{0,18})$/.test(value)) {
    const amount = BigInt(value);
    if (amount <= MAX_UGX && (allowZero || amount > 0n)) return amount;
  }
  throw new ApiError(422, "INVALID_AMOUNT", "Invalid whole-number UGX amount.");
}

function accountInput(body) {
  fields(body, ["name", "openingBalance"]);
  if (typeof body.name !== "string" || !body.name.trim() ||
      !body.name.isWellFormed() || body.name.includes("\0")) malformed();
  return { name: body.name.trim(), balance: ugx(body.openingBalance, true) };
}

function transferInput(body, key) {
  fields(body, ["senderId", "receiverId", "amount"]);
  if (typeof key !== "string" || key.startsWith("scheduler:") || !/^[!-~]{1,255}$/.test(key)) malformed();
  return { ...payment(body), idempotencyKey: key };
}

function payment(body) {
  const senderId = uuid(body.senderId);
  const receiverId = uuid(body.receiverId);
  if (senderId === receiverId) {
    throw new ApiError(422, "SAME_ACCOUNT", "Sender and receiver must differ.");
  }
  return { senderId, receiverId, amount: ugx(body.amount, false) };
}

function utc(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) malformed();
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !==
      (value.includes(".") ? value : value.replace("Z", ".000Z"))) malformed();
  return date;
}

function scheduleInput(body) {
  const keys = ["senderId", "receiverId", "amount", "startAt", "cadence"];
  if (body && Object.hasOwn(body, "endAt")) keys.push("endAt");
  fields(body, keys);
  const { cadence } = body;
  if (!["ONCE", "DAILY"].includes(cadence) || (cadence === "ONCE" && body.endAt != null)) malformed();
  const startAt = utc(body.startAt);
  const endAt = cadence === "DAILY" ? utc(body.endAt) : null;
  if (endAt && endAt < startAt) throw new ApiError(422, "INVALID_END", "End precedes start.");
  return { ...payment(body), cadence, startAt, endAt };
}

function page({ limit = "20", cursor }) {
  if (typeof limit !== "string" || !/^([1-9][0-9]?|100)$/.test(limit)) malformed();
  return { limit: Number(limit), cursor: cursor === undefined ? null : uuid(cursor) };
}

module.exports = { ApiError, MAX_UGX, malformed, uuid, accountInput, transferInput, scheduleInput, page };
