// Both middleware and route handlers use the Node runtime for database-backed session checks.
import { loginAttempts } from './login-attempts'
import NextAuth from 'next-auth'
import Credentials from 'next-auth/providers/credentials'
import type { NextAuthConfig } from 'next-auth'

declare module 'next-auth' {
  interface Session {
    user: {
      id: string
      email: string
      name: string
      role: string
      forcePasswordChange: boolean
    }
  }

  interface User {
    id: string
    email: string
    name: string
    role: string
    forcePasswordChange: boolean
  }
}

declare module 'next-auth' {
  interface JWT {
    id: string
    role: string
    forcePasswordChange: boolean
  }
}

const authConfig: NextAuthConfig = {
  providers: [
    Credentials({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        if (typeof credentials?.email !== 'string' || typeof credentials.password !== 'string' ||
            !credentials.email.trim() || credentials.email.length > 320 || !credentials.password ||
            !loginAttempts.reserve(credentials.email)) {
          return null
        }

        const { compare } = await import('bcryptjs')
        const prisma = (await import('@/lib/prisma')).default

        const email = credentials.email as string
        const password = credentials.password as string

        const user = await prisma.user.findUnique({
          where: { email },
          select: {
            id: true,
            email: true,
            name: true,
            passwordHash: true,
            role: true,
            isActive: true,
            forcePasswordChange: true,
          },
        })

        if (!user || !user.isActive || !user.passwordHash) {
          return null
        }

        const isPasswordValid = await compare(password, user.passwordHash)
        if (!isPasswordValid) {
          return null
        }

        loginAttempts.clear(email)
        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          forcePasswordChange: user.forcePasswordChange,
        }
      },
    }),
  ],
  session: {
    strategy: 'jwt',
    maxAge: 7 * 24 * 60 * 60, // 7 days
  },
  pages: {
    signIn: '/sign-in',
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id
        token.name = user.name
        token.role = user.role
        token.forcePasswordChange = user.forcePasswordChange
      } else {
        // Never accept identity or permission changes from client session updates.
        if (typeof token.id !== 'string' || !token.id) return null
        const prisma = (await import('@/lib/prisma')).default
        const current = await prisma.user.findUnique({
          where: { id: token.id },
          select: { isActive: true, name: true, email: true, role: true, forcePasswordChange: true },
        })
        if (!current?.isActive) return null
        token.name = current.name
        token.email = current.email
        token.role = current.role
        token.forcePasswordChange = current.forcePasswordChange
      }

      return token
    },
    async session({ session, token }) {
      if (token) {
        session.user.id = token.id as string
        session.user.name = token.name as string
        session.user.role = token.role as string
        session.user.forcePasswordChange = token.forcePasswordChange as boolean
      }
      return session
    },
    async authorized({ auth, request }) {
      const { pathname } = request.nextUrl
      const isLoggedIn = !!auth?.user

      // Public routes
      if (pathname === '/' || pathname.startsWith('/sign-in') || pathname.startsWith('/sign-up')) {
        return true
      }

      // API auth routes are always accessible
      if (pathname.startsWith('/api/auth')) {
        return true
      }

      // Health check is public
      if (pathname === '/api/health') {
        return true
      }

      // Behavioral UI harness routes (/test-harness/*) are public only when
      // explicitly opted in with E2E_UI_HARNESS=1, so Playwright can drive
      // the harness without a session. Without the flag these routes stay
      // behind authentication here and additionally 404 in the page
      // components themselves (src/app/test-harness/**/page.tsx). No other
      // route is affected by this gate.
      if (
        pathname.startsWith('/test-harness') &&
        process.env.E2E_UI_HARNESS === '1'
      ) {
        return true
      }

      // Everything else requires authentication
      return isLoggedIn
    },
  },
  trustHost: true,
}

export const { handlers, auth } = NextAuth(authConfig)
