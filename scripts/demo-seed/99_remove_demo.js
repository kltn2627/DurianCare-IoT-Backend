// Removes the Mongo documents created by 02_farm_cultivation_chat.js (ids prefixed "demo26-", demo chat rooms).
// Zone agronomy, season dates and filled-in tree varieties are updates, not inserts, and are left as they are.
/* global db, print */
const DEMO = /^demo26-/;
const cult = db.getSiblingDB("duriancare_cultivation");
const chat = db.getSiblingDB("duriancare_chat");
const engineers = ["1", "2", "3", "4", "5", "6"].map((n) => `d3a00000-0000-4000-8000-00000000000${n}`);
const rooms = chat.conversations.find({ engineerId: { $in: engineers } }, { _id: 1 }).toArray().map((c) => c._id.toString());
print(JSON.stringify({
  activities: cult.cultivation_activities.deleteMany({ _id: DEMO }).deletedCount,
  executions: cult.activity_executions.deleteMany({ _id: DEMO }).deletedCount,
  yieldObservations: cult.tree_yield_observations.deleteMany({ _id: DEMO }).deletedCount,
  messages: chat.messages.deleteMany({ roomId: { $in: rooms } }).deletedCount,
  conversations: chat.conversations.deleteMany({ engineerId: { $in: engineers } }).deletedCount,
  notifications: db.getSiblingDB("duriancare_notification").notifications.deleteMany({ _id: DEMO }).deletedCount,
}));
