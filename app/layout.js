import "./globals.css";

export const metadata = {
  title: "LearnLoop — Turn YouTube lectures into a course",
  description:
    "Paste a YouTube video or playlist, get lessons, a day-by-day study plan, streaks and a quiz after each lesson.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
