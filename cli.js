#!/usr/bin/env node
import os from 'node:os'
import { switches } from './index.js'

try {
  const message = await switches(os.homedir()).run(process.argv.slice(2).join(' '))
  console.log(message)
  if (message.startsWith('/') || message.startsWith('未找到')) process.exitCode = 2
} catch (error) {
  console.error('skill-switch:', error.message)
  process.exitCode = 1
}
