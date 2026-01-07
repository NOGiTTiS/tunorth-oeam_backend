// backend/src/utils/shuffle.ts

// ฟังก์ชันสุ่มแบบกำหนด Seed (Pseudo-random)
// ใช้ Algorithm: Fisher-Yates Shuffle + Simple LCG
export function seededShuffle<T>(array: T[], seed: number): T[] {
  const clonedArray = [...array]
  let m = clonedArray.length,
    t,
    i

  // ฟังก์ชันสุ่มตัวเลขจาก Seed
  const random = () => {
    const x = Math.sin(seed++) * 10000
    return x - Math.floor(x)
  }

  while (m) {
    // Pick a remaining element
    i = Math.floor(random() * m--)

    // Swap it with the current element
    t = clonedArray[m]
    clonedArray[m] = clonedArray[i]
    clonedArray[i] = t
  }

  return clonedArray
}
