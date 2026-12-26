# Multi-stage Dockerfile for Next.js with Prisma
# Uses full build (not standalone) to avoid server action tracing issues

FROM node:22-alpine AS base
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app

# Both images need the same Prisma client. App edits should invalidate
# neither dependency installation nor generation.
FROM base AS generated
ENV PUPPETEER_SKIP_DOWNLOAD=true
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked npm ci
COPY prisma/schema.prisma ./prisma/
COPY prisma.config.ts ./
# Dummy DATABASE_URL required by prisma.config.ts during generate
ARG DATABASE_URL="postgresql://dummy:dummy@localhost:5432/dummy"
RUN npx prisma generate

# Stage: Build application
FROM generated AS builder
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Keep the compiler cache on the builder and out of the runtime image.
ARG TARGETARCH
RUN --mount=type=cache,id=approval-next-${TARGETARCH},target=/app/.next/cache,sharing=locked npm run build

# Stage: Migration runner (Prisma CLI + client + seed deps)
FROM base AS migrator
COPY prisma ./prisma
COPY prisma.config.ts package.json ./
# Copy all node_modules but remove heavy unused ones
COPY --from=generated /app/node_modules ./node_modules
RUN rm -rf ./node_modules/puppeteer* ./node_modules/chromium* ./node_modules/.cache
# The seed service uses the project-local tsx installed by npm ci.
ENV NEXT_TELEMETRY_DISABLED=1

# Stage: Production runner
FROM base AS runner
# Only the application renders PDFs and serves the HTTP health probe.
RUN apk add --no-cache curl chromium nss freetype harfbuzz ca-certificates ttf-freefont
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Create non-root user for security
RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# Copy built application
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next ./.next
# Retain the full dependency tree, including the generated Prisma client.
COPY --from=generated /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./
# Copy the runtime config so `next start` reads the 15 MB Server Action limit.
COPY --from=builder /app/next.config.mjs ./
# Create the private uploads directory (outside the public web root) and
# chown it to the runtime user so the app can write the uploads_data volume.
RUN mkdir -p /app/uploads && chown nextjs:nodejs /app/uploads

USER nextjs

EXPOSE 3000

ENV PORT=3000
CMD ["npx", "next", "start"]
