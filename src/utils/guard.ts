import { verify } from "jsonwebtoken"

const JWT_SECRET = process.env.JWT_SECRET || "supersecret_tunorth_key"

export const getUser = (headers: Record<string, string | undefined>) => {
  const authHeader = headers["authorization"]
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new Error("Unauthorized: No token provided")
  }

  const token = authHeader.split(" ")[1]
  try {
    const decoded = verify(token, JWT_SECRET) as any
    return decoded // { userId, role, username, ... }
  } catch (err) {
    throw new Error("Unauthorized: Invalid token")
  }
}
