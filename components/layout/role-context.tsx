'use client'

import { createContext, useContext } from 'react'

const RoleContext = createContext<string | null>(null)

export const RoleProvider = RoleContext.Provider

/**
 * The signed-in person's role, or null outside the staff area. It decides what
 * a page offers, never what somebody may read or change: the server does that.
 */
export const useRole = () => useContext(RoleContext)
