@implemented
@sdd:desktop-updates
Feature: Desktop self-update scope by install kind
  A packaged Drumaio Studio checks the official stable release, and installs it in place only
  where the running copy can be replaced safely. Everything else falls back to opening the
  release page, and never pretends it can replace itself.

  @sdd:desktop-updates/R1.S1
  @test:tests/update-manager.test.mjs::detectInstallTarget identifies portable, NSIS, mac Applications bundle, translocated mac, and Linux
  Scenario: A packaged Windows install can update in place
    Given a packaged Windows app without PORTABLE_EXECUTABLE_FILE in its environment
    When the install target is detected
    Then the kind is win-nsis, it can install, and the install directory is the executable's folder

  @sdd:desktop-updates/R1.S2
  @test:tests/update-manager.test.mjs::detectInstallTarget identifies portable, NSIS, mac Applications bundle, translocated mac, and Linux
  Scenario: A macOS app inside Applications can update in place
    Given a packaged arm64 macOS app whose executable is inside /Applications/Drumaio Studio.app/Contents/MacOS
    When the install target is detected
    Then the kind is mac-zip, it can install, and the target is that .app bundle

  @sdd:desktop-updates/R2.S1
  @test:tests/update-manager.test.mjs::detectInstallTarget identifies portable, NSIS, mac Applications bundle, translocated mac, and Linux
  Scenario: Running from a disk image falls back to a manual update
    Given a packaged macOS app whose executable is under /Volumes/
    When the install target is detected
    Then the kind is manual, it cannot install, and the reason is move-to-applications

  @sdd:desktop-updates/R2.S2
  @test:tests/update-manager.test.mjs::detectInstallTarget identifies portable, NSIS, mac Applications bundle, translocated mac, and Linux
  Scenario: An App Translocation path falls back to a manual update
    Given a packaged macOS app whose executable path contains /AppTranslocation/
    When the install target is detected
    Then the kind is manual, it cannot install, and the reason is move-to-applications

  @sdd:desktop-updates/R2.S3
  @test:tests/update-manager.test.mjs::detectInstallTarget identifies portable, NSIS, mac Applications bundle, translocated mac, and Linux
  Scenario: Development runs and Linux fall back to a manual update
    Given an unpackaged development process, or a packaged process on Linux
    When the install target is detected
    Then the kind is manual and it cannot install

  @sdd:desktop-updates/R3.S1
  @test:tests/updater.test.mjs::selects win-nsis and mac-zip assets, enforces magic bytes, and supports public repos without token
  Scenario: The asset is chosen to match architecture and install kind
    Given an official release carrying a Windows installer and macOS archives for two architectures
    When an x64 win-nsis install and an arm64 mac-zip install each select an asset
    Then each gets the asset matching its own kind and architecture, verified by its magic bytes

  @sdd:desktop-updates/R4.S1
  @test:tests/update-launcher-mac.test.mjs::macOS helper is launched with the full install contract and handed off only once it is waiting
  Scenario: The macOS helper receives the full install contract and is awaited until ready
    Given a ready macOS update with a target bundle, candidate, backup path and verified digest
    When the install helper is launched
    Then it is run through /bin/sh with --target, --candidate, --backup, --status, --nonce, --version, --size, --sha256 and --parent-pid
    And the parent only continues once the helper reports itself waiting, and can still stop it

  @sdd:desktop-updates/R4.S2
  @test:tests/update-launcher-mac.test.mjs::a macOS helper that never reports readiness times out instead of letting the parent quit
  Scenario: A helper that never reports readiness does not let the parent quit
    Given the macOS helper has started but writes no status
    When the parent waits for its handshake
    Then waiting fails with a readiness timeout rather than handing off

  @sdd:desktop-updates/R4.S3
  @test:tests/update-launcher-mac.test.mjs::a macOS helper that dies before readiness fails loudly with its exit code
  Scenario: A helper that dies before readiness fails with its exit code
    Given the macOS helper exits with code 3 before reporting readiness
    When the parent waits for its handshake
    Then waiting fails naming exit code 3

  @sdd:desktop-updates/R4.S4
  @test:tests/update-launcher-mac.test.mjs::a macOS helper that reports an error while preparing surfaces its message
  Scenario: A helper that fails while preparing reports its reason
    Given the macOS helper writes an error status with the message "candidate digest mismatch"
    When the parent waits for its handshake
    Then waiting fails with that message

  @sdd:desktop-updates/R5.S1
  @test:web/src/workbench/workbench.test.tsx::Desktop Workbench App & Contracts blocks an update restart when active backend jobs cannot be checked
  Scenario: An unavailable backend blocks restart
    Given the workbench is ready and the job status request fails
    When the workbench is asked to prepare for an update restart
    Then it refuses to restart
