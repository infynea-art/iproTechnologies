This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Staff access and inventory

Run the app with a Node.js release that supports `node:sqlite` (tested on Node 26).
From the project directory, create the first developer account:

```sh
npm run staff:setup -- developer@example.com
```

The script prompts for a password without displaying it. Sign in at `/developer`, then use **Admin access** to create admin accounts and set their permissions. Running the setup script again with the same developer email resets that account’s password and signs out its existing sessions.

The storefront uses the same inventory as the staff workspace. On first use, the existing website listings are copied into SQLite, with their original stock totals in **Unassigned**. Use transfers to allocate those balances to stores or the warehouse. The Excel workbook is the reference for the workspace structure. It is not uploaded or synchronized.

SQLite stores products, stock changes, uploaded media and staff credentials at `.data/inventory.sqlite` by default. For hosting, run the app on a Node.js server with an HTTPS endpoint and a persistent, private volume. Set the same `IPRO_INVENTORY_DB` environment variable for both the server and the setup script if you choose a different path. Back up the database using SQLite-aware backups. Separate deployments with independent database files have independent inventories.
