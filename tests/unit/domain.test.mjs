import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hostMatchesDomain,
  isSameSite,
  normalizeDomainInput,
  siteOf,
  siteOfHost,
  urlWithoutHash,
} from '../../rules/domain.js';

test('siteOfHost: registrable domain', () => {
  assert.equal(siteOfHost('www.example.com'), 'example.com');
  assert.equal(siteOfHost('a.b.example.com'), 'example.com');
  assert.equal(siteOfHost('news.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(siteOfHost('shop.flipkart.co.in'), 'flipkart.co.in');
  assert.equal(siteOfHost('user.github.io'), 'user.github.io');
  assert.equal(siteOfHost('localhost'), 'localhost');
  assert.equal(siteOfHost('127.0.0.1'), '127.0.0.1');
  assert.equal(siteOfHost(''), '');
});

test('siteOf ignores non-web URLs', () => {
  assert.equal(siteOf('chrome://newtab/'), '');
  assert.equal(siteOf('about:blank'), '');
  assert.equal(siteOf('https://m.youtube.com/watch?v=1'), 'youtube.com');
});

test('isSameSite', () => {
  assert.equal(isSameSite('https://a.example.com/x', 'http://example.com'), true);
  assert.equal(isSameSite('https://example.com', 'https://example.org'), false);
  assert.equal(isSameSite('about:blank', 'about:blank'), false);
});

test('hostMatchesDomain never uses substring matching', () => {
  assert.equal(hostMatchesDomain('example.com', 'example.com', true), true);
  assert.equal(hostMatchesDomain('www.example.com', 'example.com', true), true);
  assert.equal(hostMatchesDomain('a.b.example.com', 'example.com', true), true);
  assert.equal(hostMatchesDomain('badexample.com', 'example.com', true), false);
  assert.equal(hostMatchesDomain('example.com.evil.net', 'example.com', true), false);
  assert.equal(hostMatchesDomain('www.example.com', 'example.com', false), false);
  assert.equal(hostMatchesDomain('example.com', 'example.com', false), true);
});

test('normalizeDomainInput', () => {
  assert.deepEqual(normalizeDomainInput('Example.com'), { domain: 'example.com', wildcard: false });
  assert.deepEqual(normalizeDomainInput('https://www.example.com/path?q=1'), { domain: 'www.example.com', wildcard: false });
  assert.deepEqual(normalizeDomainInput('*.example.com'), { domain: 'example.com', wildcard: true });
  assert.deepEqual(normalizeDomainInput('localhost'), { domain: 'localhost', wildcard: false });
  assert.equal(normalizeDomainInput(''), null);
  assert.equal(normalizeDomainInput('not a domain'), null);
  assert.equal(normalizeDomainInput('com'), null);
  assert.equal(normalizeDomainInput('-bad-.com'), null);
});

test('urlWithoutHash', () => {
  assert.equal(urlWithoutHash('https://a.com/p#x'), 'https://a.com/p');
  assert.equal(urlWithoutHash('https://a.com/p'), 'https://a.com/p');
});
