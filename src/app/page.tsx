export default function Home() {
  const appName = process.env.APP_NAME ?? "POS";
  return (
    <main className="flex min-h-screen items-center justify-center">
      <h1 className="text-4xl font-bold">{appName}</h1>
    </main>
  );
}
