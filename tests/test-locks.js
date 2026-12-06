// Web Locks are provided by browsers, but not by jsdom.
module.exports = function testLocks() {
  const tails = new Map();
  return { request(name, callback) {
    const next = (tails.get(name) || Promise.resolve()).then(callback);
    tails.set(name, next.catch(() => {}));
    return next;
  } };
};
