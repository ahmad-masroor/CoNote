# Local MongoDB Setup

CoNote connects to MongoDB through Mongoose. The API reads the connection string from `MONGO_URI`; local development defaults to:

```text
mongodb://127.0.0.1:27017/conote_dev
```

The database is created by MongoDB when CoNote first writes data. Stage 1 does not create or modify collections.

## Install MongoDB Community Server on Windows

Download the Community Server MSI from the [official MongoDB Community Server download page](https://www.mongodb.com/try/download/community). Run the installer and select **Complete**. On the service configuration screen, enable **Install MongoD as a Service** and use the default service name, `MongoDB`.

If the service was not installed with the MSI, follow MongoDB's [official Windows installation instructions](https://www.mongodb.com/docs/manual/tutorial/install-mongodb-on-windows/) and [Windows service instructions](https://www.mongodb.com/docs/manual/administration/run-mongodb-windows/).

## Start and verify the Windows service

In PowerShell, check the service:

```powershell
Get-Service -Name MongoDB
```

If it is stopped, open PowerShell as Administrator and start it:

```powershell
Start-Service -Name MongoDB
Get-Service -Name MongoDB
```

The service status should show `Running`. The API connection check below verifies that MongoDB is also accepting connections on the configured address and port.

## Configure and start CoNote

From the repository root, create `.env` only if it does not already exist, so existing local configuration is preserved:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Confirm `.env` contains the local URI, or set `MONGO_URI` to another MongoDB URI appropriate for your environment:

```dotenv
MONGO_URI=mongodb://127.0.0.1:27017/conote_dev
MONGO_CONNECT_TIMEOUT_MS=10000
```

Install dependencies and start the API:

```powershell
npm install
npm run build
npm run start --workspace=@conote/api
```

The API waits for MongoDB before it begins listening. If MongoDB is unavailable or the URI is invalid, startup fails with a generic error; the URI and driver details are not included in application logs or health responses.

## Check liveness and readiness

Liveness confirms the Node process is responding and does not depend on MongoDB:

```powershell
Invoke-RestMethod http://localhost:5000/health/live
```

The existing `/health` and `/api/v1/health` routes remain liveness aliases. Readiness requires an active Mongoose connection:

```powershell
Invoke-RestMethod http://localhost:5000/health/ready
Invoke-RestMethod http://localhost:5000/api/v1/health/ready
```

Readiness returns HTTP `200` with `status: ready` when MongoDB is connected, and HTTP `503` with `status: not_ready` otherwise. The JSON response reports only the database connection state.

## Troubleshooting

- **`ECONNREFUSED`**: Check `Get-Service -Name MongoDB`, start the service if needed, and confirm `MONGO_URI` uses the right host and port.
- **Startup timeout**: Confirm the service is listening on port `27017` and that local firewall or other software is not blocking the connection. Adjust `MONGO_CONNECT_TIMEOUT_MS` if your environment needs a longer selection timeout.
- **Authentication failure**: If MongoDB authentication is configured, provide a credential-bearing URI through the untracked local `.env`; never commit that URI. Ensure the database user and `authSource` match the server configuration.
- **Wrong database**: Check the database name at the end of `MONGO_URI`. The default is `conote_dev`.
- **`mongosh` not found**: The shell is optional for CoNote. The Windows service can be checked with `Get-Service`, and the API readiness endpoint verifies its own database connection.

The API uses `MONGO_URI` in development and tests, so tests that connect to a real server can point it at a separate test database. The Stage 1 unit tests mock Mongoose and do not read, write, or delete developer database data.
