import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  output: 'standalone',
  serverExternalPackages: ['node-ssh', 'ssh2', 'better-sqlite3', 'nodemailer'],
}

export default nextConfig
