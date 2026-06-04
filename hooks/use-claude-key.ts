'use client'
import { useState, useEffect } from 'react'

const STORAGE_KEY = 'pcd_copilot_claude_key'

export function useClaudeKey() {
  const [claudeKey, setClaudeKeyState] = useState<string>('')

  useEffect(() => {
    setClaudeKeyState(localStorage.getItem(STORAGE_KEY) ?? '')
  }, [])

  const setClaudeKey = (key: string) => {
    localStorage.setItem(STORAGE_KEY, key)
    setClaudeKeyState(key)
  }

  const clearClaudeKey = () => {
    localStorage.removeItem(STORAGE_KEY)
    setClaudeKeyState('')
  }

  return { claudeKey, setClaudeKey, clearClaudeKey }
}
