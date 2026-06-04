'use client'
import { useState, useEffect } from 'react'

const STORAGE_KEY = 'pcd_copilot_tool_rounds'
const DEFAULT = 10

export function useToolRounds() {
  const [toolRounds, setToolRoundsState] = useState(DEFAULT)

  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored) {
      const n = parseInt(stored, 10)
      if (!isNaN(n) && n >= 1 && n <= 30) setToolRoundsState(n)
    }
  }, [])

  const setToolRounds = (n: number) => {
    const clamped = Math.max(1, Math.min(30, n))
    localStorage.setItem(STORAGE_KEY, String(clamped))
    setToolRoundsState(clamped)
  }

  return { toolRounds, setToolRounds }
}
