FROM node:20-alpine AS builder
WORKDIR /app

# Native module build deps: python3/make/g++ for better-sqlite3 + ssh2/cpu-features
# linux-headers needed by cpu-features (ssh2 dependency)
RUN apk add --no-cache python3 make g++ linux-headers

COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# libc6-compat: Alpine uses musl; native binaries (better-sqlite3, ssh2) may need this shim
RUN apk add --no-cache libc6-compat

RUN addgroup -g 1001 -S nodejs && adduser -S nextjs -u 1001

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public

RUN mkdir -p /app/data && chown nextjs:nodejs /app/data
USER nextjs
VOLUME /app/data
EXPOSE 3000
ENV PORT=3000 HOSTNAME="0.0.0.0"
CMD ["node", "server.js"]
