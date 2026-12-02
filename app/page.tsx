import Feed from "./feed";

export default function Home() {
  return (
    <main>
      <h1>GoodTube</h1>
      <p className="sub">Today&apos;s picks. A short list that ends.</p>
      <Feed />
    </main>
  );
}
