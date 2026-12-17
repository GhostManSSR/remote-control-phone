import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isValidCode,
  isValidCommand,
  isValidFrame,
  parseRelayMessage,
} from '../lib/relay';

test('parses only relay messages with a string type', () => {
  assert.deepEqual(parseRelayMessage('{\"type\":\"paired\"}'), { type: 'paired' });
  assert.equal(parseRelayMessage('[]'), null);
  assert.equal(parseRelayMessage('{\"code\":\"123\"}'), null);
  assert.equal(parseRelayMessage('{bad-json'), null);
});

test('validates pairing codes and command coordinates', () => {
  assert.equal(isValidCode('12345678'), true);
  assert.equal(isValidCode('1234567'), false);
  assert.equal(isValidCode('1234567a'), false);
  assert.equal(isValidCommand({ type: 'command', action: 'tap', x: 0.5, y: 0.25 }), true);
  assert.equal(isValidCommand({ type: 'command', action: 'tap', x: 1.1, y: 0.25 }), false);
  assert.equal(isValidCommand({ type: 'command', action: 'swipe', x1: 0, y1: 0, x2: 1, y2: 1 }), true);
  assert.equal(isValidCommand({ type: 'command', action: 'unknown' }), false);
});

test('accepts only base64-like frame payloads', () => {
  assert.equal(isValidFrame({ type: 'frame', data: '/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==' }), true);
  assert.equal(isValidFrame({ type: 'frame', data: '<script>' }), false);
  assert.equal(isValidFrame({ type: 'frame', data: 123 }), false);
});
