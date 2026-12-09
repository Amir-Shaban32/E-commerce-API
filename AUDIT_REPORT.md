# AUDIT_REPORT.md

Read-only audit of the working tree on 2026-12-07. No source files were changed. The report file is the only artifact created. I did not open `.env` or `test.txt`; no secret values are reproduced. Line references are to the current working tree, which contains uncommitted changes in `package.json`, `tsconfig.json`, `src/controllers/auth/googleAuth.controller.ts`, `src/controllers/auth/register.controller.ts`, `src/utils/password.ts` and untracked `tests/`, `jest.config.js`.

## 1. Executive summary

- Maturity: an early-production prototype; strength 1 is strict TypeScript (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`) with a clean `tsc --noEmit` (`tsconfig.json:17-19`).
- Strength 2: consistent route → controller → service → model layering; Zod is used for register, products, categories and order updates.
- Strength 3: Stripe raw-body ordering and signature verification are correct (`src/app.ts:35-38`, `src/services/webhook.service.ts:19-23`).
- Strength 4: bcrypt cost 10, httpOnly refresh cookie, refresh-rotation attempt, RBAC middleware, ownership helper, and transactions for register and user deletion.
- Strength 5: server-side price snapshot/total; Swagger and AdminJS exist; `.env` is gitignored and no tracked secrets were found.
- Problem 1: registration allows role escalation; login/register/refresh leak password hashes and refresh tokens; refresh is functionally broken; user deletion is IDOR.
- Problem 2: checkout requires a pre-existing order, trusts client `payment_status`, and decrements stock non-atomically; payments never mark an order paid and refunds are effectively no-ops.
- Problem 3: several endpoints always return 500 (user get/update/delete, product delete, category update/delete) and item cancellation always returns 400.
- Problem 4: no CORS, helmet, rate limiting, CSRF, or env validation; `pnpm start` fails on the built output; all 5 test files fail.
- Problem 5: no product search, category-tree endpoint, user order history, addresses API, email verification/password reset, health check, or API versioning.

## 2. Architecture map

### 2.1 Folder responsibilities

| Path | Responsibility | Evidence |
|---|---|---|
| `src/server.ts` | Loads dotenv, connects Mongo, starts HTTP listener | `src/server.ts:1-19` |
| `src/app.ts` | Express composition, middleware order, route mounting, Swagger, webhook, AdminJS | `src/app.ts:25-80` |
| `src/config/` | Mongo connection, Passport Google strategy, numeric roles | `src/config/*.ts` |
| `src/routes/` | Express routers; auth routes are outside `/api` | `src/routes/*.ts` |
| `src/controllers/` | HTTP parsing, status codes, try/catch, ownership checks | `src/controllers/*.ts` |
| `src/services/` | Business logic and Mongoose queries | `src/services/*.ts` |
| `src/models/` | Mongoose schemas | `src/models/*.ts` |
| `src/middlewares/` | JWT auth, RBAC, ownership, error handler, price helper | `src/middlewares/*.ts` |
| `src/validation/` | Zod schemas | `src/validation/*.ts` |
| `src/types/` | Interfaces and global Express augmentation | `src/types/*.ts` |
| `src/utils/` | JWT, bcrypt, query features | `src/utils/*.ts` |
| `src/admin/` | AdminJS instance and authenticated router | `src/admin/admin.ts` |
| `src/swagger.yaml` | Static OpenAPI 3.0.3 document | `src/swagger.yaml:1-8` |
| `tests/` | Unit tests (untracked) | `tests/**/*.test.ts` |

### 2.2 Request lifecycle

1. `src/server.ts` calls `connectDB()` then `app.listen(PORT)` (`src/server.ts:8-16`).
2. `src/app.ts` mounts the Stripe webhook first with `express.raw` (`src/app.ts:35-38`), then URL-encoded/JSON parsers, cookie parser, Swagger, session, Passport, AdminJS and routers (`src/app.ts:42-76`).
3. Public routes: `POST /register`, `POST /login`, `POST /refresh`, `POST /logout`, `GET /auth/google/*`, `GET /api/products`, `GET /api/products/:id`, `GET /api/categories`, `GET /api/categories/:id`.
4. Protected routes call `authenticationMiddleware` (`src/middlewares/authentication.ts:27-53`), then optional `verifyRoles` (`src/middlewares/verifyRoles.ts:11-16`), then a controller.
5. Controllers call services; services query Mongoose models. Most controllers catch every error and return a JSON 500 themselves, so `errorHandler` is rarely reached (`src/middlewares/errorHandler.ts:4-17`).
6. The webhook bypasses JSON parsing/auth and goes straight to `stripeWebhook` (`src/app.ts:35-38`).
7. There is no JSON 404 handler; unmatched routes fall through to Express's default HTML 404.

### 2.3 Module system

- ESM: `"type": "module"` (`package.json:4`), `module: "esnext"`, `moduleResolution: "node"` (`tsconfig.json:7-8`).
- Source imports are extensionless. `tsc` preserves them, so the emitted ESM cannot resolve `./middlewares/errorHandler` in Node. Verified: `node dist/app.js` fails with `ERR_MODULE_NOT_FOUND` for `dist/middlewares/errorHandler`.
- `tsx watch src/server.ts` works in development because `tsx` resolves extensionless imports (`package.json:10`).
- `__dirname` is reconstructed with `fileURLToPath(import.meta.url)` in `src/app.ts:29-30` and `src/admin/admin.ts:17-18`.

### 2.4 Key tsconfig settings

| Setting | Value | Effect |
|---|---|---|
| `rootDir` / `outDir` | `./src` / `./dist` | Build layout; moving to `apps/api/src` requires changing both |
| `module` / `moduleResolution` | `esnext` / `node` | Emits ESM but resolves like CJS; runtime extension failure |
| `target` | `es2020` | Node 18+ assumed |
| `strict` | `true` | Good baseline |
| `noUncheckedIndexedAccess` | `true` | Forces index checks |
| `exactOptionalPropertyTypes` | `true` | Strict optional handling |
| `types` / `typeRoots` | `["node","express"]` / `./src/types`, `node_modules/@types` | Custom Express globals |
| `declaration` / `sourceMap` | `true` | Emits `.d.ts` and maps |
| `include` / `exclude` | `src/**/*` / `node_modules`, `dist` | Tests are excluded from type-check |

### 2.5 Scripts

| Script | Command | Notes |
|---|---|---|
| `build` | `tsc` | Does not copy `swagger.yaml`; emitted ESM is not runnable as-is |
| `start` | `node dist/server.js` | Fails at `dist/app.js` import resolution; `dist/swagger.yaml` is absent |
| `dev` | `tsx watch src/server.ts` | Works |
| `clean` | `rm -rf dist` | Fine |
| `test` | `vitest` | `jest.config.js` exists but is unused; tests mix Jest and Vitest APIs |
| `tree` | `tree ... > project-structure.txt` | Writes a tracked-adjacent artifact |

### 2.6 Environment loading and working directory

- `dotenv.config()` is called in `src/server.ts:4`, `src/config/dbConnection.ts:4`, `src/config/passport.ts:6`, `src/admin/admin.ts:14`, `src/utils/jwt.ts:3`, `src/middlewares/authentication.ts:4`, `src/controllers/auth/refreshTokens.controller.ts:7`, `src/services/payments.services.ts:6`, and `src/services/webhook.service.ts:6`.
- No path is passed, so dotenv resolves `.env` from `process.cwd()`. Today that is the repo root; in a monorepo, `pnpm --filter api dev` runs with `apps/api` as cwd, so the root `.env` will not be found unless a path is supplied.
- Several secrets are captured at module import time into `const`s: `src/utils/jwt.ts:5-6`, `src/middlewares/authentication.ts:6`, `src/config/passport.ts:8-9`, `src/services/payments.services.ts:8`, `src/services/webhook.service.ts:8-9`, `src/config/dbConnection.ts:6`. Import order therefore matters.
- `src/server.ts` calls `dotenv.config()` after importing `app` (`src/server.ts:1-4`). This only works incidentally because imported modules call `dotenv.config()` themselves. `src/app.ts` reads `process.env.SESSION_SECRET` without loading dotenv (`src/app.ts:55`).
- There is no startup env validation and no `.env.example` (README instructs `cp .env.example .env` at `README.md:52`, but the file is absent).
- README documents `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (`README.md:73-74`), while code reads `CLIENT_ID`/`CLIENT_SECRET` (`src/config/passport.ts:8-9`). README documents `GOOGLE_CALLBACK_URL` (`README.md:75`), but the callback is hardcoded (`src/config/passport.ts:29`).

## 3. API contract table for the frontend

Auth column: `No` = public, `Bearer` = `Authorization: Bearer <accessToken>`, `Cookie` = refresh cookie `token`, `Stripe` = Stripe signature, `AdminJS` = AdminJS form session. Role is the intended authorization. "Actual" notes known runtime defects.

### 3.1 Auth

| Method | Path | Auth | Role | Request schema | Success | Errors |
|---|---|---|---|---|---|---|
| POST | `/register` | No | Public | `createUserValidation` (`src/validation/user.validation.ts:43-51`) | 201 `{status:"success", data:user}` | 400 `{status:"fail", message:treeifyError}`; 409 `{message}`; 500 `{status:"fail", message}`; missing creds returns a raw string (`src/controllers/auth/register.controller.ts:21-23`) |
| POST | `/login` | No | Public | None (manual `username`, `password`) | 200 `{status:"success", data:user, accessToken}`; sets refresh cookie | 401 `{message}`; 404 `{message}`; 500 `{status:"fail", message}` |
| POST | `/refresh` | Cookie | Public | None | 200 `{status:"success", data:user, accessToken}`; rotates cookie | 401 `{message}`; 403 `{message}`; 500 `{status:"fail", message}`; actual flow usually 403 (`src/controllers/auth/refreshTokens.controller.ts:20`) |
| POST | `/logout` | Cookie | Public | None | 200 `{status:"success", message}`; clears cookie | 204 when no cookie (code calls `.json`, but HTTP 204 suppresses the body; `src/controllers/auth/logout.controller.ts:8`); 404; 500 |
| GET | `/auth/google/login` | No | Public | None | 302 redirect to Google | 500 `{status:"fail", message}` |
| GET | `/auth/google/callback` | No | Public | Google `code`/`state` query | 200 `{status:"success", accessToken}`; sets refresh cookie | 500 `{status:"fail", message}`; no redirect to SPA |

### 3.2 Catalog

| Method | Path | Auth | Role | Request schema | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/api/products` | No | Public | No Zod; `ApiFeatures` query (`filter`, `sort`, `fields`, `page`, `limit`, `date_from`, `date_till`) | 200 `{status:"success", length, data:[product]}` | 500 `{status:"fail", message}` |
| GET | `/api/products/:id` | No | Public | Path id only | 200 `{status:"success", data:{status, product}}` (nested) | 404 `{message}`; 500 |
| POST | `/api/products` | Bearer | Admin | `createProductsValidation` (`src/validation/products.validation.ts:5-22`) | 200 `{status:"success", message, data:{status, message, product}}` (nested) | 400 `{status:"fail", message}`; 403; 409; 500 |
| PATCH | `/api/products/:id` | Bearer | Admin | `updateProductValidation` (`src/validation/products.validation.ts:24-41`) | 200 `{status:"success", message, data:product}` | 400; 403; 404 is unreachable (missing product yields 403); 500 |
| DELETE | `/api/products/:id` | Bearer | Admin | Path id only | Intended 200 `{status:"success", message}`; actual 500 always (`src/controllers/products.controller.ts:127-130`) | 500 |
| GET | `/api/categories` | No | Public | No Zod; `ApiFeatures` query | 200 `{status:"success", length, data:[category]}` | 500 |
| GET | `/api/categories/:id` | No | Public | Path id only | 200 `{status:"success", data:{status, category}}` (nested) | 404; 500 |
| POST | `/api/categories` | Bearer | Admin | `categoryValidation` (`src/validation/categories.validation.ts:4-7`) | 200 `{status:"success", message, data:{status, message, category}}` (nested) | 400; 403; 409; 500 |
| PATCH | `/api/categories/:id` | Bearer | Admin | `categoryValidation` (name required) | Intended 200; actual 500 always (`src/controllers/categories.controller.ts:92-94`) | 500 |
| DELETE | `/api/categories/:id` | Bearer | Admin | Path id only | Intended 200; actual 500 always (`src/controllers/categories.controller.ts:125-128`) | 500 |

### 3.3 Cart

| Method | Path | Auth | Role | Request schema | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/api/cart` | Bearer | User/Admin (own cart) | None | 200 `{status:"success", data:cart}` | 403; 404; 500 |
| POST | `/api/cart/add` | Bearer | User/Admin | None (manual `product_id`, `quantity`) | 200 `{status:"success", message, data:cart}` | 400; 403; 404; 409; 500; missing `quantity` can become NaN and 500 |
| PATCH | `/api/cart` | Bearer | User/Admin | None (manual `product_id`, `quantity`) | 200 `{status:"success", message, data:cart}` | 400; 403; 404; 500 |
| DELETE | `/api/cart/:product_id` | Bearer | User/Admin | Path `product_id` | 200 `{status:"success", message, data:cart}` | 400; 403; 404; 500 |
| DELETE | `/api/cart` | Bearer | User/Admin | None | 200 `{status:"success", message}` | 403; 404; 500 |

### 3.4 Orders

| Method | Path | Auth | Role | Request schema | Success | Errors |
|---|---|---|---|---|---|---|
| POST | `/api/orders/:orderId/checkout` | Bearer | Owner/Admin | None (manual `shipping_address`, `payment_status`, `phone_number`); `createOrderValidation` exists but is unused | 200 `{status:"success", data:order}` | 400; 403; 404; 409; 500; requires an already-existing order (`src/controllers/orders.controller.ts:75-77`), so a new cart cannot start checkout |
| GET | `/api/orders/:orderId/status` | Bearer | Owner/Admin | None | 200 `{status:"success", data:delivery_status}` (string) | 403; 404; 500 |
| GET | `/api/orders` | Bearer | Admin | No Zod; `page`, `limit`, `fields`, `completed`, `cancelled`, `date_from`, `date_till`, `sort_by` | 200 `{status:"success", length, data:[order]}` | 500; passing `page`/`limit`/`fields` also becomes a Mongo field filter and returns empty (`src/services/orders.services.ts:22-48`) |
| GET | `/api/orders/:orderId` | Bearer | Owner/Admin | Path only | 200 `{status:"success", data:order}` | 403; 404; 500 |
| PATCH | `/api/orders/:orderId` | Bearer | Owner/Admin | User: `updateOrderValidation`; Admin: `adminUpdateOrderValidation` (`src/validation/orders.validation.ts:22-31`) | 200 `{status:"success", message, data:order}` | 400; 403; 404; 500; ownership is checked after the update (`src/controllers/orders.controller.ts:106-109`) |
| PATCH | `/api/orders/:orderId/cancel` | Bearer | Owner/Admin | None (optional `cancellation_reason`) | 200 `{status:"success", message}` | 403; 404; 500; ignores `orderId` and cancels the user's first order (`src/services/orders.services.ts:73`) |
| PATCH | `/api/orders/:orderId/items/:item_id/cancel` | Bearer | Owner/Admin | None (optional `cancellation_reason`) | Intended 200; actual 400 always because controller reads `product_id`, not `item_id` (`src/controllers/orders.controller.ts:130-132`) | 400 |
| PATCH | `/api/orders/:orderId/status` | Bearer | Admin | `updateStatusValidation` (`src/validation/orders.validation.ts:34-36`) | 200 `{status:"success", message, data:order}` | 400; 403; 404; 500; `"shipped"`/`"canceled"` are rejected by the model enum, so they become 500 |
| POST | `/api/orders/:orderId/return` | Bearer | Owner/Admin | None (optional `return_reason`) | 200 `{status:"success", message, data:order}` | 400; 403; 404; 500 |
| POST | `/api/orders/:orderId/return/decision` | Bearer | Admin | None (manual `return_status`, `rejection_reason`) | 200 `{status:"success", message, data:order}` | Business errors return HTTP 200 with `{status:400, message}` (`src/controllers/orders.controller.ts:286-290`) |
| POST | `/api/orders/:orderId/return/complete` | Bearer | Admin | None | Intended 200 `{status:"success", message, order}`; `return_status:"completed"` is not in the model enum, and the unawaited save rejects (`src/models/orders.model.ts:76-80`, `src/services/orders.services.ts:296-297`) | 400; 404; 500 or unhandled rejection |

### 3.5 Payments and webhook

| Method | Path | Auth | Role | Request schema | Success | Errors |
|---|---|---|---|---|---|---|
| POST | `/api/payments/create-intent` | Bearer | Owner/Admin | None (manual `order_id`, `amount`, `currency`) | 200 `{status:"success", paymentIntentId, clientSecret}` | 400; 403; 404; 409; 500; amount is compared as a float (`src/services/payments.services.ts:56-58`) |
| GET | `/api/payments/:id` | Bearer | Owner/Admin | Path id | 200 `{status:"success", payment:{status, payment}}` (nested) | 403; 404; 500 |
| GET | `/api/payments/order/:order_id` | Bearer | Owner/Admin | Path order id | 200 `{status:"success", payment:{status, payment}}` (nested) | 403; 404; 500 |
| POST | `/api/webhook` | Stripe | Stripe only | Raw Stripe event | 200 `{status:"success", received:true, message}` | 400 `{message, error}` for bad signature; 500 `{status, received:false, message}`; processing failures still return 200 (`src/controllers/webhook.controller.ts:23-30`) |

### 3.6 Users and infrastructure

| Method | Path | Auth | Role | Request schema | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/api/users` | Bearer | Admin | No Zod; `ApiFeatures` query | 200 `{status:"success", length, data:[user]}` (includes `refreshTokens`) | 500 |
| GET | `/api/users/:id` | Bearer | Owner/Admin | Path id | Intended 200; actual 500 always because a `{status,user}` wrapper is passed to `checkOwnershipOrAdmin` (`src/controllers/users.controller.ts:38-41`) | 500 |
| PATCH | `/api/users/update` | Bearer | Self | `updateUserValidation` (`src/validation/user.validation.ts:53-59`) | Intended 200; actual 500 always (`src/controllers/users.controller.ts:73-76`) | 500 |
| DELETE | `/api/users/:id` | Bearer | Owner/Admin | Path id | Intended 200; actual 500 always; also IDOR because it checks `req.id` but deletes `:id` (`src/controllers/users.controller.ts:101-109`) | 500 |
| GET | `/api-docs` | No | Public | None | Swagger UI HTML | Static YAML only; no runtime validation |
| GET | `/admin` | AdminJS | AdminJS admin | AdminJS form login | AdminJS HTML | Separate session; not part of the JWT API |

### 3.7 Envelope, pagination, filtering and sorting

- There is no consistent envelope. Examples: list `{status,length,data}`; single `{status,data}`; mutation `{status,message,data}`; payment `{status,payment}`; return-complete `{status,message,order}`; errors `{message}`, `{status:"fail",message}`, a raw string, or a body `status` code with HTTP 200.
- Single-resource endpoints often wrap a service result, producing nested `data: {status, data}` or `data: {status, product}` (`src/controllers/products.controller.ts:39-42`, `src/controllers/categories.controller.ts:40-43`, `src/controllers/payments.controller.ts:25-28`).
- Pagination: `page` default 1, `limit` default 10, `skip = (page-1)*limit` (`src/utils/apiFeatures.ts:79-86`). Response includes only `length` of the current page; no `total`, `pages`, `hasNext`, or cursor.
- Filtering: any query key except `sort`, `limit`, `fields`, `page`, `date_from`, `date_till` is treated as a Mongo equality filter; `gte|gt|lte|lt|ne` are string-replaced with `$` operators (`src/utils/apiFeatures.ts:15-56`). `date_from`/`date_till` are parsed as `dd-mm-yyyy` (`src/utils/apiFeatures.ts:90-93`). There is no text search, no allowlist, and no Zod validation of query params.
- Sorting: `sort=price,-name` becomes `"price -name"` and is passed raw to Mongoose (`src/utils/apiFeatures.ts:59-66`).
- Projection: `fields=name,price` is passed raw to `select` (`src/utils/apiFeatures.ts:69-76`).
- Orders add `completed`, `cancelled`, `sort_by` (`src/services/orders.services.ts:21-51`), but the implementation also leaks `page`, `limit`, `fields`, `sort`, `date_from`, `date_till` into the Mongo filter, so those queries usually return no documents.

## 4. Auth deep-dive

### 4.1 Token creation and delivery

| Token | Creation | Payload | Expiry | Delivery | Storage |
|---|---|---|---|---|---|
| Access | `jwt.sign` with `ACCESS_SECRET_KEY` (`src/utils/jwt.ts:9-15`) | `{userInfo:{username, role, id}}` | `15m` (`src/utils/jwt.ts:14`) | JSON body `accessToken` on login, refresh, Google callback (`src/controllers/auth/login.controller.ts:70-74`, `src/controllers/auth/refreshTokens.controller.ts:58-62`, `src/controllers/auth/googleAuth.controller.ts:68-71`) | Client memory/localStorage (not specified); server does not store it |
| Refresh | `jwt.sign` with `REFRESH_SECRET_KEY` (`src/utils/jwt.ts:16-22`) | Same shape | `1d` (`src/utils/jwt.ts:21`) | httpOnly cookie named `token` | `users.refreshTokens` string array (`src/models/users.model.ts:51-54`) |

Cookie flags on login: `httpOnly:true`, `secure:true`, `sameSite:"none"`, `maxAge:24h` (`src/controllers/auth/login.controller.ts:63-68`). Refresh and Google use the same flags (`src/controllers/auth/refreshTokens.controller.ts:55-56`, `src/controllers/auth/googleAuth.controller.ts:61-66`). No `domain`, no explicit `path` (defaults to `/`), no signed cookie, no CSRF token.

### 4.2 Refresh, rotation and revocation

- Login appends the new refresh token to the user's array and sets the cookie (`src/controllers/auth/login.controller.ts:34-68`). It attempts reuse detection by clearing all tokens if the presented cookie is not found (`:39-48`).
- Refresh clears the cookie, looks up the user with `findOne({refresh_token})` (`src/controllers/auth/refreshTokens.controller.ts:20`). The schema field is `refreshTokens`, not `refresh_token`. Mongoose strips `undefined`, so the filter becomes `{}` and returns the first user in the collection (verified with a standalone Mongoose query: `filter={}`). The subsequent username check usually fails with 403. Refresh is effectively broken for normal users.
- The new access token from refresh is generated from `{username, role}` only (`src/controllers/auth/refreshTokens.controller.ts:49-50`), omitting `id`. `authenticationMiddleware` then sets `req.id` to `undefined` (`src/middlewares/authentication.ts:44-49`), breaking ownership checks and `findOne({user_id: undefined})` queries.
- `foundUser.save()` is not awaited (`src/controllers/auth/refreshTokens.controller.ts:53`), so the rotated token may not be persisted before the response.
- If `jwt.verify` fails inside the callback, the code still continues to cast `decoded` and generate tokens (`src/controllers/auth/refreshTokens.controller.ts:39-50`); this can produce an unhandled rejection and a hanging request.
- Logout removes only the presented refresh token and clears the cookie (`src/controllers/auth/logout.controller.ts:12-20`). Access tokens remain valid for up to 15 minutes; there is no server-side denylist. Logout is public and cookie-driven, so it has no CSRF protection.
- There is no `jti`, token family, device/session table, or maximum session count. `refreshTokens` grows on every login and is only pruned on logout/refresh.

### 4.3 CORS and cookie behavior

- There is no `cors` middleware anywhere (`src/app.ts` has no import; `package.json` has no `cors` dependency). A browser SPA on a different origin cannot call this API at all: no `Access-Control-Allow-Origin`, no preflight handling.
- Even after adding CORS, the refresh cookie requires `credentials: "include"`, an exact allowed origin (not `*`), and `SameSite=None; Secure` over HTTPS. In local HTTP development, `Secure` cookies may be rejected by the browser (browser-specific; unverified).
- The access token is in the response body, so the SPA must keep it in memory (recommended) or accept XSS exposure in `localStorage`. The refresh token is not readable by JavaScript, which is good.
- No CSRF protection exists for `/refresh` or `/logout`; `SameSite=None` deliberately allows cross-site cookie sends.

### 4.4 Password handling

- Passwords are bcrypt-hashed with cost 10 (`src/controllers/auth/register.controller.ts:45`, `src/utils/password.ts:5-6`) and compared with `bcrypt.compare` (`src/controllers/auth/login.controller.ts:26`).
- `password` is `select:false` (`src/models/users.model.ts:46-50`), but `login` explicitly selects it (`:21`) and returns the whole user document (`:70-74`), leaking the hash. `register` returns the created document (`src/controllers/auth/register.controller.ts:70-73`), which also includes the hash. Refresh returns the user document with `refreshTokens` (`src/controllers/auth/refreshTokens.controller.ts:58-62`).
- Password policy is enforced only at registration (`src/validation/user.validation.ts:36-41`); there is no password change, reset, or email verification.

### 4.5 Google OAuth flow

1. `GET /auth/google/login` calls `passport.authenticate("google", {scope:["profile","email"]})` (`src/routes/googleAuth.routes.ts:8-10`).
2. Passport redirects to Google using `CLIENT_ID`/`CLIENT_SECRET` and a hardcoded `callbackURL: "http://localhost:3000/auth/google/callback"` (`src/config/passport.ts:8-9,29`). The README's `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` names do not match the code, so a deployment following the README will fail at startup or at the Google exchange.
3. Google redirects to `/auth/google/callback`; Passport authenticates, serializes the user id into an `express-session` (default MemoryStore), then `handleCallback` runs (`src/routes/googleAuth.routes.ts:11`, `src/app.ts:54-61`).
4. The browser receives JSON `{status:"success", accessToken}` and a refresh cookie (`src/controllers/auth/googleAuth.controller.ts:61-71`). It is not redirected to a SPA, so a normal browser sees raw JSON.
5. `handleGoogle` looks up by `username`, not email; creates a user with a bcrypt hash of `process.env.GOOGLE_PASSWORD` if absent (`src/controllers/auth/googleAuth.controller.ts:11-25`). It does not create a cart, unlike registration (`src/controllers/auth/register.controller.ts:56-66`), so Google users get 404 on cart endpoints until a cart is created manually.
6. No explicit OAuth `state` option or custom state verification is configured in `src/config/passport.ts:24-46`; whether `passport-google-oauth20` adds one by default is unverified. Treat as CSRF risk until confirmed.
7. `console.log(profile)` logs the full Google profile, including email, to stdout (`src/config/passport.ts:33`).

### 4.6 What a SPA must do

- Send `credentials: "include"` on `/refresh` and `/logout`; send `Authorization: Bearer <accessToken>` on all protected API calls.
- Keep the access token in memory; on 401 or 403 from a protected call, call `POST /refresh` once and retry. Today refresh usually returns 403, so this must be fixed server-side first.
- Handle two route prefixes: auth at `/login`, `/register`, `/refresh`, `/logout`, `/auth/google/*`; business at `/api/*`.
- For Google, the API must be changed to redirect back to the SPA with a one-time code or to set a cookie and redirect; the current JSON response is not usable by a normal SPA flow.
- Use HTTPS in non-local environments because of `Secure` cookies; whitelist the SPA origin in CORS and allow `Content-Type` and `Authorization` headers.
- Do not rely on `GET /api/users/:id` or `PATCH /api/users/update` until the wrapper/ownership bug is fixed; add a `GET /api/users/me` endpoint instead.

## 5. Payments deep-dive

### 5.1 Stripe model and client flow

- The API uses **PaymentIntents**, not Checkout Sessions. The client must:
  1. Create an order (currently broken; see §5.5).
  2. `POST /api/payments/create-intent` with `{order_id, amount, currency}`.
  3. Receive `{paymentIntentId, clientSecret}` (`src/controllers/payments.controller.ts:84-88`).
  4. Confirm the PaymentIntent with Stripe.js/Elements using the `clientSecret`.
  5. Poll the order/payment endpoint until the webhook updates status.
- `amount` is expected in major units and must equal `order.total` (`src/services/payments.services.ts:56-58`). The code passes `amount*100` to Stripe (`:73-76`). There is no endpoint that returns the Stripe publishable key; the SPA must be configured separately.
- `currency` is client-supplied and not checked against the order or product currency (`src/controllers/payments.controller.ts:68-70`). Orders do not store a currency at all (`src/models/orders.model.ts:47-50`).

### 5.2 Signature verification and raw body

- Correct ordering: `app.post('/api/webhook', express.raw({type:"application/json"}), stripeWebhook)` is registered before `express.json()` (`src/app.ts:35-38`).
- `verifyWebhookSig` calls `stripe.webhooks.constructEvent(rawBody, signature, WEBHOOK_SECRET_KEY)` and returns `{verified,event,error}` (`src/services/webhook.service.ts:12-30`).
- The webhook secret is read at module load (`src/services/webhook.service.ts:9`); there is no startup validation. The Stripe client is constructed without `apiVersion` (`:10`), so SDK upgrades can change event shapes.
- A reverse proxy must forward the exact raw body and `stripe-signature` header; the code is correct, but deployment configuration is unverified.

### 5.3 Idempotency and duplicate events

- No idempotency keys are passed to `stripe.paymentIntents.create` or `stripe.refunds.create` (`src/services/payments.services.ts:38-41`, `src/services/orders.services.ts:309-311`). Retries can create duplicate intents/refunds.
- `payment_intent.succeeded` checks `payment.status === "successed"` before updating (`src/services/webhook.service.ts:40`). The typo is consistent with the value written at `:50`, so duplicate succeeded events are mostly guarded, but the guard is fragile and the value is non-standard.
- There is no processed-event collection keyed by `event.id`; deduplication depends on mutable document status. `charge.refunded` is not guarded and can be applied repeatedly.
- The webhook controller returns HTTP 200 even when `webhookEvent` returns `{success:false}` (`src/controllers/webhook.controller.ts:23-30`). Stripe will not retry, so transient DB failures lose events.

### 5.4 Order status transitions

| Stage | Payment status written | Delivery status | Evidence |
|---|---|---|---|
| Checkout | Whatever the client sends (`pending`, `paid`, `failed`) | `pending` | `src/services/orders.services.ts:183-191` |
| Payment succeeded webhook | `processing` | unchanged | `src/services/webhook.service.ts:58-61` |
| Payment failed webhook | Payment doc `failed`; order unchanged | unchanged | `src/services/webhook.service.ts:79-87` |
| Charge refunded webhook | `refunded` | unchanged | `src/services/webhook.service.ts:118-124` |
| Cancel order | `cancelled` (then refund branch checks `paid`, which was already overwritten) | `cancelled` | `src/services/orders.services.ts:97-109` |
| Return complete | `cancelled` or `refunded` | unchanged | `src/services/orders.services.ts:289-298` |

- The model enum includes `paid` (`src/models/orders.model.ts:29-33`), but no code path writes it. `cancelOrderService` sets `payment_status="cancelled"` at `:98` and then checks `payment_status === 'paid'` at `:103`, so the refund branch is unreachable.
- `orders.payment_intent_id` is declared (`src/models/orders.model.ts:51-54`) but never written. `savePayment` stores the intent only on the payment document (`src/services/payments.services.ts:88-97`). All refund paths read `order.payment_intent_id` (`src/services/orders.services.ts:104,136,290,307`), so refunds return 404 and never call Stripe.
- Admin order update allows `payment_status:"failed"` (`src/validation/orders.validation.ts:29`), but the model enum does not include `failed` (`src/models/orders.model.ts:32`), producing a Mongoose validation 500.
- `updateTrack` allows `"shipped"`/`"canceled"` (`src/validation/orders.validation.ts:35`), while the model enum uses `out_for_delivery`/`cancelled` (`src/models/orders.model.ts:37`), producing 500s. It also sets `delivered_at` and `completed_at` for every status (`src/controllers/orders.controller.ts:227-230`).

### 5.5 Checkout and stock timing

- `POST /api/orders/:orderId/checkout` first requires `getOrderService(orderId)` to find an existing order (`src/controllers/orders.controller.ts:75-77`). `checkoutService` then creates a **new** order from the cart (`src/services/orders.services.ts:146-193`). There is no `POST /api/orders` endpoint. A new cart therefore cannot be checked out through the public API.
- `checkoutService` reads the cart, checks each product's stock, subtracts stock with `product.stock_quantity -= quantity; await product.save()` (`:160-168`), then creates the order (`:183-191`). If a later product fails or order creation fails, earlier decrements are not rolled back; there is no Mongo transaction.
- Stock is decremented **before** payment confirmation. Abandoned/failed payments leave stock reduced. `payment_intent.payment_failed` does not restore stock (`src/services/webhook.service.ts:70-93`).
- The total is a sum of `price_at_purchase * quantity` in major units (`:170-181`), with no tax, shipping, or discount. Currency is not stored on the order.
- The controller clears the cart after `checkoutService` returns (`src/controllers/orders.controller.ts:83`). If clearing fails, the order exists and the cart remains, allowing a duplicate checkout.

### 5.6 Failure, refund and duplicate handling summary

- Failed payment: payment document becomes `failed`; order remains `pending`; stock remains decremented; no retry limit or cleanup.
- Refund: only reachable through cancel/return paths, which are blocked by the missing `order.payment_intent_id`; `handleRefund` also ignores its own failure return at call sites (`src/services/orders.services.ts:104-108`).
- Partial refunds are not supported; `charge.refunded` sums all refunds and marks the whole order `refunded` (`src/services/webhook.service.ts:114-124`).
- Duplicate succeeded events are mostly idempotent by the `"successed"` typo; duplicate refund events are not deduplicated; no event-id store.
- Cancellation restocking is unreliable: order cancellation restocks every item including already-cancelled items (`src/services/orders.services.ts:85-95`); item cancellation adds stock but never saves the product (`:121-124`); return completion does not restock at all (`:282-298`).

## 6. Data model review

### 6.1 Schemas and relations

| Model | Key fields | Relations | Indexes | Notes |
|---|---|---|---|---|
| `Users` (`src/models/users.model.ts`) | `username`, `email`, `phone_number`, `shipping_address[]`, `payment_method[]`, `last_login`, `password` (`select:false`), `refreshTokens[]`, `role` numeric | Referenced by cart/orders/payments | `username` unique, `email` unique (non-sparse) | Role enum `[1188,2100]`; `shipping_address` is an array but `IUsers` declares a single object (`src/types/users.types.ts:3-8,24-34`) |
| `Products` (`src/models/products.model.ts`) | `name`, `description`, `category_id`, `price`, `currency`, `brand`, `images[]`, `stock_quantity`, `ratings` | `category_id` → `categories` | `name` unique | No index on `category_id`; `price`/`stock_quantity` are unconstrained Numbers at the schema level |
| `categories` (`src/models/category.model.ts`) | `name`, `parent_category_id` | `parent_category_id` → `"category"` | None | Ref name `"category"` does not match the registered model `"categories"`, so `populate` would fail; no tree endpoint or cycle check |
| `cart` (`src/models/cart.model.ts`) | `user_id`, `items[{product_id,quantity}]`, `updated_at` | `user_id` → `Users` | None | One cart per user is not enforced by a unique index; duplicate carts are possible |
| `orders` (`src/models/orders.model.ts`) | `user_id`, `order_items[]`, `shipping_address[]`, `payment_status`, `delivery_status`, `total`, `payment_intent_id`, `refund_*`, `return_*` | `user_id` → `"users"` (wrong case; model is `Users`) | None | `shipping_address` is an array of objects; `return_status` enum lacks `completed`; `payment_status` enum lacks `failed`; `delivery_status` enum lacks `shipped` |
| `Payments` (`src/models/payments.model.ts`) | `user_id`, `order_id`, `method`, `payment_intent_id`, `amount`, `currency`, `status`, `failure_reason` | `user_id` → `Users`, `order_id` → `orders` | None | `status` is a free String (no enum); `payment_intent_id` and `order_id` are not unique/indexed |

### 6.2 Indexes and integrity

- The only declared indexes are unique `Users.username`, unique `Users.email`, and unique `Products.name` (`src/models/users.model.ts:6-14`, `src/models/products.model.ts:5-9`).
- There are no indexes on `cart.user_id`, `orders.user_id`, `orders.created_at`, `payments.order_id`, `payments.payment_intent_id`, or `products.category_id`. List/detail queries will collection-scan as data grows.
- `email` is unique but optional; a non-sparse unique index permits only one document with a missing/null email in MongoDB, which is fragile for OAuth/provisioned users.
- Category name is not unique; duplicate prevention is a race-prone `findOne` check (`src/services/categories.services.ts:30-31`).
- Cart `user_id` is not unique; registration creates one cart, but Google users get none and concurrent creation could duplicate.
- Orders and payments have no unique constraint tying one payment intent to one order; duplicate intents/documents are possible.

### 6.3 Soft deletes, transactions and money

- Soft deletes: **not implemented**. Products and categories are hard-deleted (`src/services/products.services.ts:69`, `src/services/categories.services.ts:70`); users are hard-deleted (`src/services/users.services.ts:37-39`); orders are never deleted but use status/cancellation. README's "Soft Deletes" claim (`README.md:32`) is inaccurate.
- Transactions: only registration (user + cart, `src/controllers/auth/register.controller.ts:41-68`) and user deletion (user + cart, `src/services/users.services.ts:34-50`) use Mongo sessions. Checkout, order updates, payments, refunds, and restocking do not. Atlas is required for transactions per README (`README.md:41`); whether the actual deployment supports them is unverified.
- Money representation: product `price`, order item `price_at_purchase`, and order `total` are floating-point Numbers in major units (`src/models/products.model.ts:19-22`, `src/types/order.types.ts:3-10`, `src/models/orders.model.ts:47-50`). `payments.amount` is in cents (`src/services/payments.services.ts:93`), while `orders.refund_amount` is divided by 100 (`src/services/webhook.service.ts:114-116`). This mixed-unit model is error-prone.
- Float comparison bug: `Math.round(order.total * 100) !== amount * 100` (`src/services/payments.services.ts:56-58`). For `total=19.99`, `19.99*100` is `1998.9999999999998`, so a correct client amount of `19.99` is rejected. Only totals with exact binary representations work.
- Checkout total excludes shipping/tax/discount; there is no coupon or fee model.
- Stock: integer field with no `min:0` at the schema level; add-to-cart checks stock (`src/services/cart.services.ts:56-63`), but cart updates do not. Checkout re-checks (`src/services/orders.services.ts:164-165`) and then does a read-modify-write decrement without `$inc`, version checks, or a transaction, so concurrent checkouts can oversell.
- Order/cart item arrays have no unique product constraint; duplicate cart lines can be created by races, and cancellation/restock logic iterates blindly.

## 7. Validation inventory

| File | Schema / helper | What it validates | Used? | Frontend/shared? |
|---|---|---|---|---|
| `src/validation/user.validation.ts` | `createUserValidation` (`:43-51`) | Register body: username, email, optional phone/addresses/payment methods, password, role | Yes (`register.controller.ts:32`) | Shared, but remove client-controlled `role` or force it server-side |
| `src/validation/user.validation.ts` | `updateUserValidation` (`:53-59`) | Profile patch: username/email/phone/addresses/payment methods; `.strict()` | Yes (`users.services.ts:59`) | Shared |
| `src/validation/user.validation.ts` | `phoneValidation`, `addressValidation`, `paymentValidation`, `roleValidation` (`:6-34`) | Reusable field rules | Internal | Internal; could be shared as building blocks |
| `src/validation/products.validation.ts` | `createProductsValidation` (`:5-22`) | Product create: name, description, category ObjectId, positive price, 3-letter currency, brand, image URLs, positive integer stock, positive ratings | Yes (`products.services.ts:33`) | Shared for admin UI |
| `src/validation/products.validation.ts` | `updateProductValidation` (`:24-41`) | Partial product update; `.strict()` | Yes (`products.services.ts:48`) | Shared for admin UI |
| `src/validation/categories.validation.ts` | `categoryValidation` (`:4-7`) | Category name + optional parent ObjectId; not `.strict()` | Yes (create/update) | Shared; make update fields optional (currently `name` is required on PATCH) |
| `src/validation/cart.validation.ts` | `cartValidation` (`:4-8`) | Full cart document: user_id, items string array, ISO date | **No** (dead) | Internal/dead; frontend needs a different `{product_id, quantity}` schema |
| `src/validation/orders.validation.ts` | `createOrderValidation` (`:15-20`) | Order items, shipping address, payment status, phone | **No** (dead) | Should be shared and used for checkout |
| `src/validation/orders.validation.ts` | `updateOrderValidation` (`:22-25`) | User order patch: shipping address array, phone; `.strict()` | Yes (`orders.controller.ts:103-106`) | Shared |
| `src/validation/orders.validation.ts` | `adminUpdateOrderValidation` (`:28-31`) | Admin payment status and `order_status`; `.strict()` | Yes | Shared/admin; `order_status` is not a model path and is silently ignored |
| `src/validation/orders.validation.ts` | `updateStatusValidation` (`:34-36`) | Admin delivery status enum | Yes | Shared/admin; enum does not match the model |
| `src/validation/payments.validation.ts` | `paymentValidation` (`:5-11`) | user_id, order_id, method_id, amount, status | **No** (dead) | Internal/dead; create-intent has no schema |
| `src/validation/orders.validation.ts` | `objectIdSchema`, `phoneValidation`, `itemSchema`, `shippingSchema` | Reusable field rules | Internal | Internal/shared building blocks |
| `src/validation/products.validation.ts`, `categories.validation.ts`, `cart.validation.ts`, `payments.validation.ts` | `objectIdSchema` | 24-hex ObjectId | Internal | Internal/shared |

Missing request schemas (currently manual parsing): login body, cart add/update body, checkout body, create-intent body, cancellation reason, return request/decision bodies, and all list query params. These should be added before or in `packages/shared`.

## 8. What is done well

- Strict TypeScript with `strict`, `noUncheckedIndexedAccess`, and `exactOptionalPropertyTypes` (`tsconfig.json:17-19`); `pnpm exec tsc --noEmit` exits 0.
- Clear separation of routes, controllers, services, models, validation, middleware, and types; route files are small and map directly to resources (`src/routes/api/*.ts`).
- Zod is used at real trust boundaries for registration, product CRUD, category CRUD, and order updates/status; `z.treeifyError` gives field-level errors (`src/controllers/auth/register.controller.ts:32-38`, `src/controllers/orders.controller.ts:215-221`).
- Stripe raw-body handling is correctly ordered before JSON parsing, and signatures are verified with the official SDK (`src/app.ts:35-38`, `src/services/webhook.service.ts:12-30`).
- Refresh tokens are httpOnly cookies, bcrypt cost 10 is used, and refresh-token rotation/reuse detection is attempted (`src/controllers/auth/login.controller.ts:39-68`, `src/utils/password.ts:5-6`).
- RBAC is centralized in `verifyRoles` (`src/middlewares/verifyRoles.ts:11-16`), and ownership is centralized in `checkOwnershipOrAdmin` (`src/middlewares/checkOwner.ts:4-9`), even though it is misused in several controllers.
- Registration and user deletion use Mongo transactions for the user+cart pair (`src/controllers/auth/register.controller.ts:41-68`, `src/services/users.services.ts:34-50`).
- Order items store `price_at_purchase` and the order total is computed server-side from DB prices, not from client input (`src/services/orders.services.ts:160-181`).
- The order cancellation/return workflow models reasons, timestamps, admin decisions, and a 10-day return window (`src/services/orders.services.ts:233-299`).
- Swagger UI and AdminJS are present, `.env` is gitignored (` .gitignore:3`), and no secrets were found in tracked files.
- Unit tests exist for cart services, `ApiFeatures`, JWT, and password hashing (`tests/unit/**`), even though the suite currently fails.

## 9. What is missing or incomplete for a real storefront

### 9.1 Must-have

| Item | Status / evidence |
|---|---|
| CORS for the SPA | Missing entirely; no `cors` dependency or middleware (`src/app.ts:25-80`, `package.json:43-64`) |
| Working refresh/session | Broken lookup and missing `id` in refreshed access token (`src/controllers/auth/refreshTokens.controller.ts:20,49-50`) |
| Safe registration/login responses | Role escalation and password-hash/refresh-token leakage (`src/validation/user.validation.ts:50`, `src/controllers/auth/login.controller.ts:21,70-74`) |
| User self-service endpoints | `GET /api/users/:id`, `PATCH /api/users/update`, `DELETE /api/users/:id` all 500; no `GET /api/users/me` |
| Order creation / usable checkout | Checkout requires an existing order and creates a new one; no `POST /api/orders` (`src/controllers/orders.controller.ts:75-77`) |
| Payment-to-order linkage | `orders.payment_intent_id` never written; order never becomes `paid`; refunds are no-ops (`src/services/payments.services.ts:88-97`, `src/services/webhook.service.ts:58-61`) |
| User order history | `GET /api/orders` is admin-only; no `GET /api/orders/me` or user filter (`src/routes/api/orders.routes.ts:28`) |
| Product search | Only exact Mongo field filters; no `q`/text search, no allowlist (`src/utils/apiFeatures.ts:15-56`) |
| Category tree | `parent_category_id` exists but no tree endpoint/populate; ref name is wrong (`src/models/category.model.ts:8-11`) |
| Stock integrity | Non-atomic decrement, no rollback, no restore on failed payment (`src/services/orders.services.ts:160-191`) |
| Health/versioning/404 | No `/health`, no `/api/v1`, no JSON 404 handler (`src/app.ts:63-80`) |
| Build/run correctness | `pnpm start` fails on ESM extensions and missing `dist/swagger.yaml` |

### 9.2 Should-have

| Item | Status / evidence |
|---|---|
| Email verification and password reset | No token/model/route; registration logs in immediately |
| User addresses CRUD | `shipping_address[]` exists on the user model (`src/models/users.model.ts:18-23`) but there are no address endpoints |
| Order cancellation correctness | Order cancel ignores `orderId`; item cancel has a route/param mismatch; restock is unreliable (`src/services/orders.services.ts:73,115-124`; `src/controllers/orders.controller.ts:130-132`) |
| Reviews | Only a numeric `ratings` field on products (`src/models/products.model.ts:39-42`); no review model/routes |
| Product image upload | `images` accepts URL strings only (`src/validation/products.validation.ts:12-19`); no upload/storage endpoint |
| Pagination metadata | No total/pages/hasNext; only page `length` (`src/controllers/products.controller.ts:16-20`) |
| Indexes | Missing on `cart.user_id`, `orders.user_id`, `payments.order_id`, `payments.payment_intent_id`, `products.category_id` |
| Env validation at startup | No schema; `process.env.X!` non-null assertions throughout (`src/utils/jwt.ts:5-6`, `src/config/passport.ts:8-9`) |
| Rate limiting / helmet / logging | No rate limiter, helmet, or structured logger (`src/app.ts`; `package.json`) |
| Tests and CI | 5/5 test files fail; no integration tests for auth/checkout/webhook; no CI config |

### 9.3 Nice-to-have

| Item | Status |
|---|---|
| Wishlist | No model or route |
| Coupons/discounts/tax/shipping calculation | Order total is item sum only (`src/services/orders.services.ts:180-181`) |
| Multi-currency correctness | Product has `currency`; order has none; payment currency is client-supplied (`src/models/products.model.ts:23-26`, `src/models/orders.model.ts:47-50`) |
| Saved payment methods / Stripe customers | User `payment_method[]` stores last4/provider only (`src/models/users.model.ts:24-41`); no Stripe customer id |
| Email/SMS notifications | No mailer/queue |
| OpenAPI generated from Zod | Static YAML only (`src/swagger.yaml`), with drift |
| Docker/graceful shutdown/observability | No Dockerfile, no SIGTERM handling, no metrics/tracing |
| Admin audit log | AdminJS default CRUD; no audit trail |

## 10. Security and reliability findings

| Severity | Finding | Evidence | Recommended fix |
|---|---|---|---|
| Critical | Registration allows client-supplied `role`, so anyone can create an admin (`1188`) | `src/validation/user.validation.ts:29-34,50`; `src/controllers/auth/register.controller.ts:32,46-54` | Remove `role` from public registration; force `ROLES_LIST.user`; seed admins separately |
| Critical | Login returns the full user document including password hash and refresh tokens; register returns the password hash; refresh returns refresh tokens | `src/controllers/auth/login.controller.ts:21,70-74`; `src/controllers/auth/register.controller.ts:70-73`; `src/controllers/auth/refreshTokens.controller.ts:58-62` | Return an explicit DTO; never serialize `password`/`refreshTokens`; add `toJSON` transform |
| Critical | Refresh lookup uses a non-existent field `refresh_token`, so Mongoose queries `{}` and returns the first user; refresh is broken and can target the wrong account | `src/controllers/auth/refreshTokens.controller.ts:20`; schema `src/models/users.model.ts:51-54` | Use `{refreshTokens: token}`; add a `jti`/session id; rotate atomically |
| Critical | Refreshed access tokens omit `id`; downstream ownership and `user_id` queries become undefined | `src/controllers/auth/refreshTokens.controller.ts:49-50`; `src/middlewares/authentication.ts:44-49` | Include `id` in the refresh payload; validate payload shape with Zod |
| Critical | User deletion is IDOR: it checks ownership of `req.id` but deletes `:id` | `src/controllers/users.controller.ts:101-109` | Load `:id`, check ownership on that document, then delete |
| Critical | Checkout trusts client `payment_status`; a user can mark an order `paid` without payment | `src/controllers/orders.controller.ts:79`; `src/services/orders.services.ts:187` | Ignore client payment status; always create `pending`; let webhook transition |
| Critical | AdminJS uses hardcoded fallback credentials and plain string comparison, and is mounted unconditionally | `src/admin/admin.ts:51-64` | Require env credentials, hash/compare with bcrypt, disable AdminJS in production or protect it behind SSO/VPN |
| High | No CORS; browser SPA cannot call the API | `src/app.ts:25-80`; `package.json:43-64` | Add `cors` with an explicit origin allowlist and `credentials:true` |
| High | No helmet, rate limiting, or CSRF protection; refresh/logout are cookie-driven with `SameSite=None` | `src/app.ts`; `src/controllers/auth/login.controller.ts:63-68` | Add helmet, `express-rate-limit` on auth, CSRF token or same-site deployment |
| High | Webhook returns 200 on processing failure, so Stripe does not retry | `src/controllers/webhook.controller.ts:23-30` | Return 5xx when processing fails; log and alert |
| High | Refunds are unreachable because `orders.payment_intent_id` is never set; refunds have no idempotency key | `src/services/payments.services.ts:88-97`; `src/services/orders.services.ts:104,136,290,309` | Store the intent on the order; pass an idempotency key; reconcile via webhook |
| High | Stock decrement is a non-atomic read-modify-write before payment; no rollback/restore | `src/services/orders.services.ts:160-191`; `src/services/webhook.service.ts:70-93` | Use atomic `$inc` with `stock_quantity >= qty`, a transaction, and a reservation/expiry job |
| High | Order cancellation ignores `orderId` and cancels the first order for the user; item cancellation never saves restocked stock | `src/services/orders.services.ts:73,115-124` | Pass `orderId` into the service, query by `_id` + `user_id`, save product updates |
| High | Several endpoints always 500 due to passing service wrappers into `checkOwnershipOrAdmin` | `src/controllers/users.controller.ts:38-41,73-76,101-109`; `src/controllers/products.controller.ts:127-130`; `src/controllers/categories.controller.ts:92-94,125-128` | Unwrap service results; type `checkOwnershipOrAdmin` and add tests |
| High | Item-cancel route uses `:item_id` but controller reads `product_id`, so it always returns 400 | `src/routes/api/orders.routes.ts:37`; `src/controllers/orders.controller.ts:130-132` | Align param name or support both |
| Medium | No env validation; missing secrets fail at request time or crash at import | `src/utils/jwt.ts:5-6`; `src/config/passport.ts:8-9`; `src/app.ts:55` | Add a Zod env schema and fail fast at startup |
| Medium | `connectDB` catches and logs connection errors, so the server starts without a DB | `src/config/dbConnection.ts:9-16`; `src/server.ts:8-16` | Rethrow after logging; add retry/backoff and readiness state |
| Medium | Error responses expose raw internal messages; `errorHandler` sends `err.message` (the stack is logged server-side, not returned, but Mongo/internal messages still leak) | `src/middlewares/errorHandler.ts:10-12`; every controller catch block | Use typed errors with safe public messages and a request id |
| Medium | Query building is unvalidated: arbitrary filters, raw `sort`/`fields`, uncapped `limit`. Express 5's default simple query parser limits nested-object operator injection, but the code is one parser setting away from NoSQL injection and has no sanitization/allowlist | `src/utils/apiFeatures.ts:15-86`; `node_modules/express/lib/application.js:97` sets `query parser` to `simple` | Validate query params with Zod; allowlist sortable/filterable fields; cap limit; add `express-mongo-sanitize`/`sanitizeFilter` |
| Medium | OAuth has no explicit state handling, a hardcoded callback, and logs the full Google profile | `src/config/passport.ts:24-46`; `src/controllers/auth/googleAuth.controller.ts:11-25` | Add state/PKCE, env callback URL, remove profile logging |
| Medium | `express-session` uses the default MemoryStore for OAuth/AdminJS | `src/app.ts:54-58`; `src/admin/admin.ts:69-74` | Use a persistent session store (Redis/Mongo) or stateless OAuth |
| Medium | Dependency advisories: full audit 7 critical / 79 high / 76 moderate / 12 low; prod-only 2 critical / 60 high / 58 moderate / 9 low | `pnpm audit` on 2026-12-07 | Upgrade `mongoose` (>=8.24.3), `proxy-addr`, and AdminJS transitive deps; re-audit |
| Low | No `.env.example`; `pnpm-lock.yaml` is gitignored; package name contains a space; README claims soft deletes and `GOOGLE_*` names that do not match code | `.gitignore:4`; `package.json:2`; `README.md:32,52,73-75` | Add `.env.example`, track the lockfile, rename the package, correct README |
| Low | No health check, API versioning, graceful shutdown, or JSON 404 | `src/app.ts:63-80`; `src/server.ts:8-16` | Add `/health`, `/api/v1`, SIGTERM handling, and a 404 middleware |

## 11. Code quality and tests

### 11.1 Duplication and layering

- The same `try/catch` + `res.status(500).json({status:"fail",message:err.message})` block is repeated in every controller (roughly 40 `res.status(500)` call sites, e.g. `src/controllers/products.controller.ts:21-27`, `src/controllers/orders.controller.ts:33-39`, `src/controllers/users.controller.ts:23-29`). A shared async wrapper/error type would remove it.
- Controllers contain business logic: checkout clears the cart (`src/controllers/orders.controller.ts:83`), `updateTrack` mutates the order (`:227-230`), return approval maps service status to a body status (`:286-290`), and ownership is checked after an update (`:106-109`).
- Services return HTTP-like `{status, message, data}` objects, mixing transport concerns into business logic (`src/services/orders.services.ts:146-212`, `src/services/products.services.ts:27-41`). This is also why controllers pass wrappers into `checkOwnershipOrAdmin`.
- `getPrice` lives in `src/middlewares/getPrice.ts` but is called by `orders.services.ts:6,170`; a middleware directory is the wrong layer for a data helper.
- `ApiFeatures` is typed with `any`-heavy query objects and `console.log`s every filter (`src/utils/apiFeatures.ts:18,27,53`).

### 11.2 Naming and dead code

- Inconsistent names/spellings: `categoriesModel` vs `categoryModel`, `ordersModel`, `userModel`; `dublicatProduct` (`src/services/products.services.ts:30`), `Prdouct` (`src/controllers/products.controller.ts:88`), `successed` (`src/services/webhook.service.ts:40,50`), `canceled` vs `cancelled` (`src/types/order.types.ts:63`, `src/models/orders.model.ts:37`), `refresh_token` vs `refreshTokens` (`src/controllers/auth/refreshTokens.controller.ts:20`), `order_status` vs `delivery_status` (`src/validation/orders.validation.ts:30`).
- Dead/unused code: `createOrderValidation`, `paymentValidation`, `cartValidation`, `completeOrderService` (`src/services/orders.services.ts:214`), `__dirname` in `src/admin/admin.ts:17-18`, and `src/types/adminjs-mongoose.d.ts` workaround.
- `dist/` contains stale duplicates (`dist/controllers/logout.controller.js`, `dist/lib/apiFeatures.js`, `dist/models/Products/...`) that do not match `src/`; `dist/` is gitignored, so this is a local artifact, not a repo issue.
- Dependencies likely unused: `express-formidable`, `method-override`, `supertest` (no integration tests), `@jest/globals` in production dependencies, `@types/stripe` (Stripe ships types), and both Jest and Vitest toolchains.

### 11.3 Tests

- `pnpm exec vitest run`: **5/5 test files failed**; 11 tests executed, 4 failed, 7 passed. Four files fail to load because they import `@jest/globals` outside Jest (`tests/unit/services/cart.services.test.ts`, `tests/unit/utils/apiFeatures.test.ts`, `tests/unit/utils/jwt.test.ts`, `tests/unit/utils/password.test.ts`). The only Vitest-native file, `tests/unit/services/test.test.ts`, has 4 assertion/data failures (e.g. `new Types.ObjectId("123")`, message punctuation mismatches).
- `tests/unit/utils/password.test.ts` imports `hashePassword`, but `src/utils/password.ts` exports `hashPassword`; it is not type-checked because `tsconfig.json` excludes tests.
- `jest.config.js` configures `ts-jest` and ESM, but `package.json` runs `vitest`; there is no `vitest.config.ts`, and `tests/setup/testSetup.ts` sets `ACCESS_SECRET`/`REFRESH_SECRET` while code reads `ACCESS_SECRET_KEY`/`REFRESH_SECRET_KEY`.
- Coverage: only cart services, `ApiFeatures`, JWT, and password utilities. No tests for auth middleware/refresh/logout, Google OAuth, products/categories, orders/checkout, payments/webhook, or controllers. No integration or e2e tests.
- `tests/` is untracked (`git status` shows `?? tests/`), so the suite is not in the repository history.

### 11.4 Checks

| Check | Result |
|---|---|
| `pnpm exec tsc --noEmit` | Exit 0, no diagnostics |
| `pnpm exec vitest run` | Exit 1; 5/5 files fail; 4/11 tests fail |
| `pnpm audit` | 7 critical, 79 high, 76 moderate, 12 low (metadata counts; 172 advisory records) |
| `pnpm audit --prod` | 2 critical, 60 high, 58 moderate, 9 low |
| Lint | No ESLint/Prettier config or `lint` script |
| Build | Not run (would write `dist/`); existing `dist/` inspected. `node dist/app.js` fails with `ERR_MODULE_NOT_FOUND`; `dist/swagger.yaml` is absent |

## 12. Monorepo readiness

| Area | Issue | Evidence | Action |
|---|---|---|---|
| Workspace | No `pnpm-workspace.yaml`; root is the app package | repo root | Add `pnpm-workspace.yaml` with `apps/*`, `packages/*`; move app to `apps/api` |
| Package name | `"name": "e-commerce API"` contains a space, awkward for workspace filters | `package.json:2` | Rename to `@shop/api` (and `@shop/shared`, `@shop/web`) |
| Lockfile | `pnpm-lock.yaml` is gitignored, so installs are not reproducible | `.gitignore:4` | Track the lockfile at the workspace root |
| tsconfig | `rootDir: ./src`, `outDir: ./dist`; no project references/path aliases | `tsconfig.json:4-5` | Add `apps/api/tsconfig.json` and `packages/shared/tsconfig.json`; use references or Vite aliases |
| ESM resolution | `moduleResolution: node` + extensionless imports emits ESM that Node cannot resolve | `tsconfig.json:7-8`; verified `node dist/app.js` | Use `module/moduleResolution: NodeNext` and `.js` extensions, or build with `tsup`/`esbuild` |
| Swagger file | `YAML.load(path.join(__dirname, "swagger.yaml"))`; `tsc` does not copy YAML | `src/app.ts:31-32`; `dist/` has no `swagger.yaml` | Add a copy step or import/inline the spec; path must be relative to the built file |
| Env loading | `dotenv.config()` uses cwd; root `.env` will not be found from `apps/api` | `src/server.ts:4`; `src/config/dbConnection.ts:4`; etc. | Load from an explicit path or inject env via the process manager; add env validation |
| Hardcoded URLs | Google callback and Swagger server are `localhost:3000` | `src/config/passport.ts:29`; `src/swagger.yaml:8` | Move to `GOOGLE_CALLBACK_URL`, `WEB_URL`, `API_URL` env vars |
| Scripts | `start`/`build`/`test` assume root layout; tests import `../../../src` | `package.json:8-13`; `tests/**` | Add workspace scripts; run tests with a Vitest config; update relative paths |
| AdminJS bundle | AdminJS writes `.adminjs/` at cwd; `src/admin/admin.ts:17-18` computes unused `__dirname` | `.adminjs/` exists untracked | Configure a stable bundle path and ignore generated artifacts |
| Shared Zod | `user.validation.ts` imports `ROLES_LIST` from app config; schemas are otherwise pure Zod | `src/validation/user.validation.ts:1-4` | Move roles to `packages/shared` or use string enums; keep schemas framework-free |
| Shared types | Types import Mongoose `Document`/`Types` | `src/types/users.types.ts:1`, `src/types/order.types.ts:1`, `src/types/cart.types.ts:1` | Define API DTOs separately from Mongoose document types |
| Shared request bodies | Several request bodies have no schema; some schemas are dead | §7 | Add login/cart/checkout/payment/return schemas to `packages/shared` |
| Zod version | Schemas use Zod 4 APIs (`z.email`, `z.iso.date`) | `src/validation/user.validation.ts:45`; `src/validation/cart.validation.ts:7` | Pin Zod 4 in `packages/shared`; ensure Vite resolves the same instance |

Positive note for extraction: the validation files are pure Zod today; none imports Express or Mongoose. The only app coupling is `ROLES_LIST` in `src/validation/user.validation.ts:1-4`, which should move to `packages/shared` (or become a string enum). The Mongoose coupling is confined to `src/types/*.types.ts` and the models, so request schemas can be shared once DTO types are separated from `Document` types.

## 13. Frontend integration blockers

1. **CORS**: add `cors` with the SPA origin(s), `credentials:true`, and allowed headers `Content-Type, Authorization`. Without it, every cross-origin `fetch` fails.
2. **Cookies**: decide the deployment topology. For cross-site SPA/API, use `SameSite=None; Secure` over HTTPS; for same-site, use `SameSite=Lax`. Add `path:"/"`, a domain if needed, and CSRF protection. Fix the refresh endpoint before relying on cookies.
3. **Refresh contract**: fix `findOne({refreshTokens: token})`, include `id` in the new access token, await `save()`, and return a stable `{accessToken, user}` shape. Add a `GET /api/users/me` endpoint.
4. **OAuth redirect**: after Google, redirect to the SPA (for example `${WEB_URL}/auth/callback?code=...`) or set the refresh cookie and redirect to `${WEB_URL}`. The current JSON response cannot be consumed by a normal SPA. Use an env callback URL and add `state`.
5. **Response normalization**: choose one envelope (`{data, meta}` or `{success, data, error}`), flatten the nested `data:{status,...}` wrappers, and add machine-readable error codes. The SPA should not have to special-case `{message}`, `{status:"fail",message}`, raw strings, and HTTP 200 business errors.
6. **Checkout**: add `POST /api/orders` (or make checkout create the order) and stop requiring a pre-existing `orderId`. Validate the body with `createOrderValidation`; force `payment_status:"pending"` server-side.
7. **Payments**: return the server-computed amount/currency, store `payment_intent_id` on the order, set `paid` on success, and expose an order/payment status endpoint the SPA can poll after Stripe confirmation. Fix the float comparison and currency validation.
8. **Order history**: add `GET /api/orders/me` (paginated) and populate product summaries; the current admin-only list is unusable for customers.
9. **Cart UX**: `GET /api/cart` returns only `product_id`/`quantity`; it has no product name/price/image and no subtotal. Populate products and return totals, or the SPA must issue N+1 product requests.
10. **Catalog UX**: add `q` search, category filtering, price range, and a category tree endpoint. Current filtering is raw Mongo equality/operators and there is no `GET /api/categories/tree`.
11. **Broken endpoints**: fix `GET /api/users/:id`, `PATCH /api/users/update`, `DELETE /api/users/:id`, `DELETE /api/products/:id`, `PATCH/DELETE /api/categories/:id`, and item cancellation before exposing them in the UI.
12. **Pagination metadata**: return `total`, `page`, `limit`, `pages`, or a cursor; the SPA cannot build pagination from `length` alone.
13. **Swagger accuracy**: `/register` claims a JWT cookie is set (`src/swagger.yaml:16-17`), `/logout` and `/refresh` declare bearer auth (`src/swagger.yaml:100-101,122-123`) but use cookies, `/api/products` documents `sort` as an integer (`src/swagger.yaml:395`) but the code expects a comma string, and `Orders` enums do not match the model (`src/swagger.yaml:2092-2095`). Generated clients will be wrong.
14. **Base path/versioning**: auth is at `/login`/`/register` while business routes are at `/api/*`; there is no `/api/v1`. Pick a stable base URL and version before building the SPA.
15. **Images**: products accept URL strings only; if the admin UI needs uploads, add an upload endpoint/storage integration or keep image URLs external.

## 14. Prioritized roadmap

1. **Scaffold the pnpm workspace and fix the build/run path** — Effort: M — Files: `pnpm-workspace.yaml`, `package.json`, `apps/api/tsconfig.json`, `apps/api/src/app.ts`, `apps/api/src/server.ts`. Add `apps/api`, `apps/web`, `packages/shared`; make ESM runnable (NodeNext or `tsup`), copy Swagger, fix `start`/`build`/`test`.
2. **Fix auth criticals** — Effort: M — Files: `src/validation/user.validation.ts`, `src/controllers/auth/*.ts`, `src/controllers/users.controller.ts`, `src/services/users.services.ts`, `src/utils/jwt.ts`. Remove public `role`, return DTOs without password/refresh tokens, fix refresh lookup/id/await, fix user CRUD wrappers and delete IDOR.
3. **Add transport security and config validation** — Effort: S — Files: `src/app.ts`, `src/config/env.ts` (new), `package.json`. CORS, helmet, rate limiting, CSRF/cookie strategy, startup env validation.
4. **Normalize responses and operational endpoints** — Effort: M — Files: `src/app.ts`, controllers, `src/middlewares/errorHandler.ts`, new `src/middlewares/notFound.ts`. One envelope, error codes, `/health`, `/api/v1`, JSON 404, request logging.
5. **Fix checkout and stock integrity** — Effort: L — Files: `src/controllers/orders.controller.ts`, `src/services/orders.services.ts`, `src/validation/orders.validation.ts`. Create the order from the cart, validate the body, force `pending`, use a transaction or atomic stock updates.
6. **Fix payment/order reconciliation** — Effort: L — Files: `src/services/payments.services.ts`, `src/services/webhook.service.ts`, `src/controllers/webhook.controller.ts`, `src/services/orders.services.ts`. Store `payment_intent_id` on the order, set `paid`, fix float/currency, return 5xx on webhook failure, add event-id dedupe and refund idempotency.
7. **Fix cancellation and returns** — Effort: M — Files: `src/controllers/orders.controller.ts`, `src/services/orders.services.ts`, `src/validation/orders.validation.ts`, `src/models/orders.model.ts`, `src/routes/api/orders.routes.ts`. Use `orderId`, align route/controller params, save restocks, fix `cancelled`/`canceled`/`completed` enums and state transitions.
8. **Add order history and populate cart/order data** — Effort: M — Files: `src/routes/api/orders.routes.ts`, `src/controllers/orders.controller.ts`, `src/services/orders.services.ts`, `src/services/cart.services.ts`. Add `GET /api/orders/me`, product summaries, and cart totals.
9. **Add product search, category tree, and indexes** — Effort: M — Files: `src/utils/apiFeatures.ts`, `src/services/products.services.ts`, `src/services/categories.services.ts`, models. Add `q`/category/price filters and a tree endpoint.
10. **Validate queries and pagination** — Effort: M — Files: `src/utils/apiFeatures.ts`, `src/validation/*.ts`, controllers. Cap `limit`, allowlist filters/sorts, return `total`/`page`/`pages`.
11. **Extract shared Zod schemas and DTOs** — Effort: M — Files: `packages/shared/src/**`, `src/validation/**`, `src/types/**`. Add login/cart/checkout/payment/return schemas; remove Mongoose types from shared code.
12. **Rework Google OAuth for the SPA** — Effort: M — Files: `src/config/passport.ts`, `src/controllers/auth/googleAuth.controller.ts`, `src/routes/googleAuth.routes.ts`, env config. Env callback, state, redirect to the web app with a code/cookie, create a cart for Google users.
13. **Add storefront features** — Effort: L — Files: new models/routes/services; `src/models/users.model.ts`, `src/models/products.model.ts`. Addresses CRUD, email verification/password reset, reviews, wishlist, image upload (choose based on scope).
14. **Consolidate tests and CI** — Effort: M — Files: `tests/**`, `vitest.config.ts` (new), `package.json`, `.github/workflows/*`. Fix the failing unit tests, add integration tests for auth/checkout/webhook, add ESLint/Prettier and CI.
15. **Harden AdminJS and dependencies** — Effort: S/M — Files: `src/admin/admin.ts`, `package.json`, `pnpm-lock.yaml`. Env-only credentials, hashed comparison, disable/protect in production, upgrade vulnerable packages.

## 15. Open questions for the owner

1. What are the production SPA and API origins, and will they be same-site or cross-site? This determines `SameSite`, cookie domain, and CORS.
2. Is the API always served over HTTPS in production? `Secure` cookies require it.
3. Should public registration ever create admins, or should admins be seeded only? The current `role` field is a critical escalation path.
4. What is the intended checkout sequence? Is an order supposed to exist before `/checkout` (and if so, which endpoint creates it)?
5. Which currency/ies are supported, and are prices stored in major units or cents? The current code mixes both.
6. Should Google accounts be linked by email to existing users, or should a new user always be created? Current code matches by display name.
7. Is AdminJS intended for production, and who should access it? It currently uses env/fallback credentials and a plain string comparison.
8. Do you need inventory reservations/expiry, or is decrement-at-checkout acceptable? This affects the stock model and cleanup jobs.
9. Should refunds support partial amounts and multiple refunds per order? Current code assumes a full refund.
10. Which test framework is canonical: Jest or Vitest? Both configs exist and the suite is split.
11. Is MongoDB Atlas with transaction support the only target, or must local standalone MongoDB work? Several flows depend on transactions.
12. Are product images expected to be uploaded to this API, or hosted externally and referenced by URL?
13. Do you need tax/shipping calculation, coupons, or multi-currency before launch?
14. What Node version and deployment target are planned (long-running Node, serverless, Docker)? This affects ESM/build and session storage choices.
