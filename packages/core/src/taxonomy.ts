// The fixed topic taxonomy shared by viewers (on-device profile) and
// advertisers (targeting vectors). Order matters: vectors are indexed by it.

export interface Topic {
  id: string;
  label: string;
  emoji: string;
  /** Short line for the onboarding swipe card. */
  blurb: string;
  /** Card gradient, two CSS colours. */
  hue: [string, string];
}

export const TOPICS: readonly Topic[] = [
  { id: "gaming", label: "Gaming", emoji: "🎮", blurb: "Consoles, indie gems, esports", hue: ["#7c3aed", "#2563eb"] },
  { id: "fitness", label: "Fitness", emoji: "🏋️", blurb: "Gyms, running, home workouts", hue: ["#f97316", "#ef4444"] },
  { id: "travel", label: "Travel", emoji: "✈️", blurb: "Trips, hostels, hidden beaches", hue: ["#06b6d4", "#3b82f6"] },
  { id: "food", label: "Food", emoji: "🍜", blurb: "Recipes, street food, delivery", hue: ["#f59e0b", "#ef4444"] },
  { id: "fashion", label: "Fashion", emoji: "👟", blurb: "Sneakers, streetwear, drops", hue: ["#ec4899", "#8b5cf6"] },
  { id: "beauty", label: "Beauty", emoji: "💄", blurb: "Skincare, makeup, grooming", hue: ["#f472b6", "#fb7185"] },
  { id: "tech", label: "Tech", emoji: "💻", blurb: "Gadgets, laptops, phones", hue: ["#0ea5e9", "#6366f1"] },
  { id: "music", label: "Music", emoji: "🎧", blurb: "Gigs, headphones, playlists", hue: ["#a855f7", "#ec4899"] },
  { id: "movies", label: "Movies & TV", emoji: "🎬", blurb: "Streaming, cinema, anime", hue: ["#ef4444", "#7c3aed"] },
  { id: "sports", label: "Sports", emoji: "⚽", blurb: "Football, cricket, gear", hue: ["#22c55e", "#0ea5e9"] },
  { id: "finance", label: "Money", emoji: "💸", blurb: "Saving, budgeting, investing", hue: ["#10b981", "#14b8a6"] },
  { id: "crypto", label: "Crypto", emoji: "🪙", blurb: "Wallets, chains, the future", hue: ["#f59e0b", "#a855f7"] },
  { id: "education", label: "Learning", emoji: "🎓", blurb: "Courses, languages, skills", hue: ["#3b82f6", "#14b8a6"] },
  { id: "books", label: "Books", emoji: "📚", blurb: "Novels, audiobooks, comics", hue: ["#b45309", "#f59e0b"] },
  { id: "pets", label: "Pets", emoji: "🐶", blurb: "Dogs, cats, everything fluffy", hue: ["#f97316", "#facc15"] },
  { id: "home", label: "Home", emoji: "🛋️", blurb: "Decor, plants, cosy corners", hue: ["#84cc16", "#22c55e"] },
  { id: "cars", label: "Cars & Bikes", emoji: "🏍️", blurb: "EVs, motorbikes, road trips", hue: ["#64748b", "#0ea5e9"] },
  { id: "outdoors", label: "Outdoors", emoji: "🏕️", blurb: "Hiking, camping, climbing", hue: ["#16a34a", "#65a30d"] },
  { id: "parenting", label: "Family", emoji: "🧸", blurb: "Kids, parenting, family time", hue: ["#fb923c", "#f472b6"] },
  { id: "health", label: "Wellness", emoji: "🧘", blurb: "Sleep, mindfulness, nutrition", hue: ["#14b8a6", "#8b5cf6"] },
  { id: "art", label: "Art & Design", emoji: "🎨", blurb: "Illustration, design, crafts", hue: ["#e11d48", "#f59e0b"] },
  { id: "photography", label: "Photography", emoji: "📷", blurb: "Cameras, editing, travel shots", hue: ["#475569", "#a855f7"] },
  { id: "coffee", label: "Coffee", emoji: "☕", blurb: "Beans, cafés, latte art", hue: ["#92400e", "#d97706"] },
  { id: "sustainability", label: "Eco", emoji: "🌱", blurb: "Low-waste, climate, repair", hue: ["#15803d", "#0d9488"] },
  { id: "career", label: "Career", emoji: "💼", blurb: "Jobs, side hustles, startups", hue: ["#1d4ed8", "#0f766e"] },
] as const;

export const TOPIC_COUNT = TOPICS.length; // 25

export type Vector = number[];

export function topicIndex(id: string): number {
  const i = TOPICS.findIndex((t) => t.id === id);
  if (i < 0) throw new Error(`unknown topic ${id}`);
  return i;
}

export function zeroVector(fill = 0): Vector {
  return Array.from({ length: TOPIC_COUNT }, () => fill);
}

export function clamp01(x: number): number {
  return Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0;
}

/** A vector of exactly TOPIC_COUNT entries in [0, 1]. */
export function normalizeVector(v: readonly number[]): Vector {
  const out = zeroVector();
  for (let i = 0; i < TOPIC_COUNT; i++) out[i] = clamp01(Number(v[i] ?? 0));
  return out;
}

/** Targeting from a sparse map such as { fitness: 1, outdoors: 0.6 }. */
export function vectorFrom(weights: Record<string, number>): Vector {
  const v = zeroVector();
  for (const [k, w] of Object.entries(weights)) v[topicIndex(k)] = clamp01(w);
  return v;
}

/** The top `n` topics of a vector, for display. */
export function topTopics(v: readonly number[], n = 3): { topic: Topic; weight: number }[] {
  return TOPICS.map((topic, i) => ({ topic, weight: v[i] ?? 0 }))
    .filter((x) => x.weight > 0.05)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, n);
}
