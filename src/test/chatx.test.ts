// The browser's link classifier (public/chatx.js) must never throw on what someone types in chat.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = readFileSync(join(import.meta.dir, '../../public/chatx.js'), 'utf8')
const ChatX = new Function(`const ICON = {}; ${src}; return ChatX`)() as {
  classify: (url: string) => { fallback: string } | null
}

test('a Figma link with a broken escape still gets a card instead of throwing', () => {
  expect(() => ChatX.classify('https://figma.com/file/%E0%A4%A')).not.toThrow()
  expect(ChatX.classify('https://figma.com/file/%E0%A4%A')?.fallback).toBe('%E0%A4%A')
  expect(ChatX.classify('https://figma.com/file/My-Board')?.fallback).toBe('My Board')
})
