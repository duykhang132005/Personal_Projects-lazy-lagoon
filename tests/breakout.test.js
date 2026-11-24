const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { isOverlayOpen, isBlockingOverlayOpen } = require('../js/breakout.js');

function fakeOverlay(visible, ariaHidden) {
  return {
    classList: { contains: (name) => name === 'visible' && !!visible },
    getAttribute: (name) => (name === 'aria-hidden' ? ariaHidden : null),
  };
}

describe('Breakout overlay open helper', () => {
  test('is closed when the overlay is missing, hidden, or aria-hidden', () => {
    assert.equal(isOverlayOpen(null), false);
    assert.equal(isOverlayOpen(fakeOverlay(false, 'true')), false);
    assert.equal(isOverlayOpen(fakeOverlay(true, 'true')), false);
    assert.equal(isOverlayOpen(fakeOverlay(false, 'false')), false);
  });

  test('is open only when the overlay is visible and aria-hidden is false', () => {
    assert.equal(isOverlayOpen(fakeOverlay(true, 'false')), true);
  });

  test('isBlockingOverlayOpen detects open leaderboard or loader overlays', () => {
    const makeDoc = (map) => ({ getElementById: (id) => map[id] || null });
    assert.equal(isBlockingOverlayOpen(makeDoc({})), false);
    assert.equal(
      isBlockingOverlayOpen(makeDoc({ 'lb-overlay': fakeOverlay(false, 'true'), 'loader-overlay': fakeOverlay(false, 'true') })),
      false
    );
    assert.equal(
      isBlockingOverlayOpen(makeDoc({ 'lb-overlay': fakeOverlay(true, 'false') })),
      true
    );
    assert.equal(
      isBlockingOverlayOpen(makeDoc({ 'loader-overlay': fakeOverlay(true, 'false') })),
      true
    );
  });
});
