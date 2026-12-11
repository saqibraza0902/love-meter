Deno.serve((request) => {
  if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });

  const url = new URL(request.url);
  const completed = url.searchParams.get("flow") === "success";
  const scheme = Deno.env.get("APP_RETURN_SCHEME") || "lovemeter";
  const safeScheme = /^[A-Za-z][A-Za-z0-9+.-]*$/.test(scheme) ? scheme : "lovemeter";
  const heading = completed ? "Thanks for supporting Love Meter" : "Checkout closed";
  const message = completed
    ? "If your payment succeeded, your account will update after Polar confirms it."
    : "You can return to the app whenever you are ready.";
  const appUrl = `${safeScheme}://payment`;

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <title>${heading}</title>
    <style>
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f7f2eb; color: #4a413a; font: 16px system-ui, sans-serif; }
      main { box-sizing: border-box; width: min(440px, calc(100% - 32px)); padding: 32px 24px; border: 1px solid #eee4d9; border-radius: 20px; background: #fffdfa; text-align: center; }
      h1 { font-size: 24px; }
      p { color: #82766d; line-height: 1.6; }
      a { display: inline-block; margin-top: 16px; padding: 13px 20px; border-radius: 12px; background: #a65f65; color: white; font-weight: 700; text-decoration: none; }
    </style>
  </head>
  <body>
    <main>
      <h1>${heading}</h1>
      <p>${message}</p>
      <a href="${appUrl}">Return to Love Meter</a>
    </main>
    <script>window.location.replace(${JSON.stringify(appUrl)});</script>
  </body>
</html>`;

  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    },
  });
});
