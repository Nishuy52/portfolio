/**
 * Pages still being worked on. next.config.ts sends visitors to /in-progress
 * instead, and a project's card has no "Read more" while its page is here.
 * Delete a line to put that page up. SHOW_UNFINISHED=1 shows them all.
 */
export const UNFINISHED: readonly string[] = process.env.SHOW_UNFINISHED
  ? []
  : [
      "/knowledge",
      "/basecamp",
      // Every gear and trip page; Contact is done.
      "/basecamp/:page((?!contact$).+)",
      "/projects/multi-robot-ros2",
      "/projects/cmu-vln-2026",
      "/projects/cde2310-rescue-turtlebot",
      "/projects/reef-video-mapper",
      "/projects/alexandroid",
    ];

export const isUp = (path: string): boolean => !UNFINISHED.includes(path);
