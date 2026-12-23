// The link-title fetcher must never be talked into reaching private addresses.
import { expect, test } from 'bun:test'
import { fetchable, isPrivateAddress, titleOf } from '@/lib/linkpreview'

test('private, loopback, VPN, Docker, metadata and odd addresses are blocked', () => {
  for (const ip of [
    '127.0.0.1',
    '10.0.19.68',
    '100.64.0.1',
    '100.127.255.255',
    '172.17.0.2',
    '172.31.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fd7a:115c:a1e0::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '2002:7f00:1::',
    'not-an-ip',
  ])
    expect(isPrivateAddress(ip)).toBe(true)
  for (const ip of ['8.8.8.8', '140.82.112.3', '172.15.0.1', '100.63.0.1', '2607:f8b0:4005::200e'])
    expect(isPrivateAddress(ip)).toBe(false)
  expect(isPrivateAddress('203.0.113.7', ['203.0.113.7'])).toBe(true)
})

test('only https links to the card sites are ever fetched', () => {
  expect(fetchable('https://docs.google.com/spreadsheets/d/x/edit')).not.toBeNull()
  expect(fetchable('https://www.notion.so/page')).not.toBeNull()
  expect(fetchable('https://team.notion.site/page')).not.toBeNull()
  for (const u of [
    'http://docs.google.com/x',
    'https://docs.google.com:8443/x',
    'https://user:pw@docs.google.com/x',
    'https://docs.google.com.evil.example/x',
    'https://evil.example/docs.google.com',
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://localhost/',
    'https://admin.internal.example.com/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'nope',
  ])
    expect(fetchable(u)).toBeNull()
})

test('titles: og:title wins, entities decode, sign-in pages give nothing', () => {
  expect(titleOf('<head><title>Plain</title></head>')).toBe('Plain')
  expect(titleOf('<meta property="og:title" content="Q4 &amp; Q1 plan"><title>x</title>')).toBe(
    'Q4 & Q1 plan'
  )
  expect(titleOf('<title>Sign in - Google Accounts</title>')).toBeNull()
  expect(titleOf('<p>no title</p>')).toBeNull()
})
