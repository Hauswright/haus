# Windows Code Signing Guide (`Haus.exe` & `haus-mcp.exe`)

`verified: 2026-12-14`

Signing `Haus.exe` and `haus-mcp.exe` proves to Windows and your users that the executables came from you and were not modified in transit.

---

## Recommended Path: Azure Artifact Signing (`$9.99/month`)

Microsoft **Azure Artifact Signing** (formerly *Azure Trusted Signing*) is the lowest-cost, zero-dongle signing service for Windows:

- **Cost:** `$9.99/month` (Basic tier, up to 5,000 signatures/month).
- **Eligibility:** Individual developers in the **United States or Canada** are eligible directly (no 3-year LLC/business history required; only organizations need 3 years of tax history).
- **No hardware token:** Microsoft holds the signing key in an Azure HSM and issues 72-hour auto-renewed certificates with permanent RFC 3161 timestamps.
- **Honest SmartScreen note:** Microsoft removed instant SmartScreen bypass for EV certificates in 2024. Both Azure Artifact Signing and traditional OV/EV certificates build SmartScreen reputation through verified downloads — Azure Artifact Signing shows your verified publisher name immediately and builds Microsoft reputation natively.

---

## One-Time Setup (5 Steps on Your Windows PC)

1. **Create an Azure Artifact Signing account** in the Azure Portal (`https://portal.azure.com` → search **Artifact Signing** → Basic `$9.99/mo`).
2. **Submit Individual Identity Validation** inside that Artifact Signing account (personal legal name & ID verification; Microsoft says it can take 1–30 business days).
3. **Create a Public Trust Certificate Profile** once validation succeeds, and assign yourself the **Artifact Signing Certificate Profile Signer** RBAC role on that account.
4. **Install signing tools on Windows** (PowerShell):
   ```powershell
   winget install Microsoft.AzureCLI
   winget install Microsoft.WindowsSDK.10.0.22621
   dotnet tool install --global TrustedSigning.Client
   az login
   ```
5. **Sign and re-zip your release in one command:**
   ```powershell
   .\tools\sign-win.ps1 `
     -ZipPath .\Haus-v0.2.17-win-x64.zip `
     -Endpoint "https://eus.codesigning.azure.net" `
     -AccountName "<your-artifact-signing-account>" `
     -CertProfileName "<your-public-trust-profile>"
   ```

The script unzips `Haus-v0.2.17-win-x64.zip`, Authenticode-signs both `Haus.exe` and `haus-mcp.exe` with Microsoft's RFC 3161 timestamp server, verifies both signatures (`signtool verify /pa`), writes a fresh `SHA256.txt`, and outputs `Haus-v0.2.17-win-x64-signed.zip`.

---

## How Testers Verify a Signed Build

```powershell
Get-AuthenticodeSignature .\Haus.exe, .\haus-mcp.exe | Format-List Path, Status, SignerCertificate
Get-FileHash .\Haus.exe, .\haus-mcp.exe -Algorithm SHA256
```

`Status` must be `Valid` and the `SHA256` hashes must match `SHA256.txt`.
