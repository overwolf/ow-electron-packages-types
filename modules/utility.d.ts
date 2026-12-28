/**
 * @packageDocumentation
 *
 * This module provides utility methods for tracking and managing game-related events
 * such as game launch, exit, and scanning for installed games. It is used to enable 
 * event-driven behavior based on a user's game activity.
 *
 * @example
 * ```ts
 * const utility: IOverwolfUtilityApi = new OverwolfUtility();
 *
 * utility.trackGames({ includeUnsupported: true });
 *
 * utility.on('game-launched', (gameInfo) => {
 *   console.log('Game launched:', gameInfo.name);
 * });
 *
 * utility.on('game-exit', (gameInfo) => {
 *   console.log('Game exited:', gameInfo.name);
 * });
 *
 * const installedGames = await utility.scan();
 * console.log('Installed games:', installedGames);
 * ```
 */

/**
 * Reason `canInjectElevated()` reports {@link ElevatedInjectionCapability.supported} as `false`.
 */
type ElevatedInjectionUnsupportedReason =
  /**
   * `owe-helper-ui.exe` / `owe-helper-ui-x86.exe` are not installed yet in
   * `%CommonProgramFiles%\<app-name>\`. Call `installHighElevationHelper()` to fix this.
   */
  | 'helper-not-installed'
  /**
   * The account running the app is a standard (non-administrator) user. A
   * uiAccess helper launched from such an account only gets a MEDIUM+16
   * integrity token, and Windows will not map a hook dll into a HIGH
   * integrity (elevated) game.
   *
   * Call `installElevationBroker()` to inject anyway; without it the game has
   * to run un-elevated, or the account needs administrator rights.
   */
  | 'account-cannot-elevate';

/**
 * Reports whether an elevated (HIGH integrity) game can actually be injected
 * under the account the app is running as.
 *
 * @example
 * ```ts
 * const capability = await api.canInjectElevated();
 * if (!capability.supported) {
 *   console.warn('Cannot inject elevated games:', capability.reason);
 * }
 * ```
 */
interface ElevatedInjectionCapability {
  /**
   * `true` only when an elevated game can actually be injected right now.
   */
  readonly supported: boolean;

  /**
   * Set when {@link supported} is `false`.
   */
  readonly reason?: ElevatedInjectionUnsupportedReason;

  /**
   * `true` when the account can obtain a HIGH integrity token
   * (administrator). When the check itself cannot run this is reported as
   * `true`, so an undetermined account is attempted rather than blocked.
   */
  readonly accountCanElevate: boolean;

  /**
   * `true` when the uiAccess helper binaries are installed.
   */
  readonly helperInstalled: boolean;

  /**
   * `true` when the LocalSystem broker service is registered. It makes
   * elevated injection possible regardless of {@link accountCanElevate}.
   */
  readonly brokerInstalled: boolean;

  /**
   * `true` when the installed broker is older than the one in the running
   * utility package. It keeps working; call `installElevationBroker()` again
   * to update it, which prompts for UAC.
   *
   * @since 2.15.4
   */
  readonly brokerUpdateAvailable?: boolean;
}

/**
 * The value a failed elevation or Vulkan layer call rejects with:
 * `installHighElevationHelper()`, `isHighElevationHelperInstalled()`,
 * `canInjectElevated()`, `installElevationBroker()`,
 * `uninstallElevationBroker()`, `registerVulkanLayer()`,
 * `unregisterVulkanLayer()` and `getVulkanLayerStatus()`.
 *
 * It is a plain object, not an `Error` instance: `err instanceof Error` is
 * `false`, and there is no stack trace.
 *
 * @example
 * ```ts
 * try {
 *   await api.installElevationBroker();
 * } catch (err) {
 *   const { message, exitCode } = err as UtilityApiError;
 *   if (exitCode === 1223) {
 *     console.warn('User cancelled UAC prompt');
 *   } else {
 *     console.error('Broker install failed:', message, exitCode);
 *   }
 * }
 * ```
 */
interface UtilityApiError {
  /**
   * Describes the failure.
   */
  readonly message: string;

  /**
   * Exit code of the elevated installer process. Only set by the calls that
   * prompt for UAC (`installHighElevationHelper()`,
   * `installElevationBroker()` and `uninstallElevationBroker()`), and only
   * when the installer actually ran - it is absent when the call failed
   * before that, e.g. a missing helper binary.
   *
   * `1223` (ERROR_CANCELLED) means the user cancelled the UAC prompt.
   */
  readonly exitCode?: number;
}

/**
 * Result of `registerVulkanLayer()` and `getVulkanLayerStatus()`.
 */
interface VulkanLayerStatus {
  /**
   * `true` when `registerVulkanLayer()` is in effect for your app.
   */
  readonly registered: boolean;

  /**
   * `true` when games that run as administrator are covered too. `false`
   * means only games that run normally are covered.
   */
  readonly coversElevatedGames: boolean;
}

/**
 * Defines the API for managing game launch and utility operations.
 */
interface IOverwolfUtilityApi {
  /**
   * Register games you want to track.
   *
   * Once a game that matches the filter is launched or exited, the appropriate
   * event listeners will be triggered.
   *
   * @param filter - Configuration specifying which games to register and whether to include unsupported titles.
   */
  trackGames(filter: GamesFilter): Promise<void>;

  /**
   * Scans the system for installed games that match the provided filter.
   *
   * If a game is installed on multiple platforms (e.g. both Steam and Epic Games),
   * each installation is returned as a separate `InstalledGameInfo` entry.
   * These entries share the same `id`; their `path` differs, and each carries the
   * store IDs known for it.
   *
   * @param filter - Optional. Configuration specifying which games to include in the scan.
   * @returns A promise that resolves to an array of `InstalledGameInfo` objects representing the installed games.
   */
  scan(filter?: GamesFilter): Promise<InstalledGameInfo[]>;

   /**
   * Install ow-electron helpers to
   * `%CommonProgramFiles%\<app-name>\` with UAC elevation.
   * Allows injection into high elevation games.
   * No-ops if files are already present.
   *
   * @throws {@link UtilityApiError} `exitCode 1223` — user cancelled the UAC prompt (ERROR_CANCELLED)
   * @throws {@link UtilityApiError} any other `exitCode` — the installer process failed. Log `err.exitCode` and investigate.
   * @throws {@link UtilityApiError} no `exitCode` — the call failed before the installer ran. Log `err.message`.
   *
   * @remarks
   * The helper binaries are installed to:
   * - `%CommonProgramFiles%\<app-name>\owe-helper-ui.exe` (x64)
   * - `%CommonProgramFiles%\<app-name>\owe-helper-ui-x86.exe` (x86)
   *
   * @example
   * ```ts
   * // Check whether the helper is already installed
   * const installed: boolean = await api.isHighElevationHelperInstalled();
   *
   * // Trigger UAC-elevated installation (shows a UAC prompt to the user)
   * try {
   *   await api.installHighElevationHelper();
   *   console.log('Helper installed successfully');
   * } catch (err) {
   *   const { message, exitCode } = err as UtilityApiError;
   *   if (exitCode === 1223) {
   *     // User cancelled the UAC prompt — not an error, just inform the user
   *     console.warn('User cancelled UAC prompt');
   *   } else {
   *     console.error('Installation failed:', message, exitCode);
   *   }
   * }
   * ```
   *
   * @example Typical integration flow
   * ```ts
   * async function ensureElevatedInjection(api: IOverwolfUtilityApi) {
   *   const installed = await api.isHighElevationHelperInstalled();
   *   if (!installed) {
   *     await api.installHighElevationHelper(); // may throw — handle UAC cancel
   *   }
   *   // Injection into elevated games now happens automatically on game launch
   * }
   * ```
   * @returns Resolves when installation completes.
   */
  installHighElevationHelper?(): Promise<void>;

   /**
   * Returns true if ow-electron helpers is already installed in
   * `%CommonProgramFiles%\<app-name>\`.
   *
   * @returns `true` if the helper is installed and ready.
   * @throws {@link UtilityApiError}
   *
   * @remarks
   * This only reports whether the binaries are present. On a standard
   * (non-administrator) account they can be present and elevated injection
   * still won't work — use `canInjectElevated()` to decide what to tell the
   * user.
   *
   * @example
   * ```ts
   * const installed: boolean = await api.isHighElevationHelperInstalled();
   * if (!installed) {
   *   // Prompt the user to run the one-time setup before injecting into elevated games
   * }
   * ```
   */
  isHighElevationHelperInstalled?(): Promise<boolean>;

  /**
   * Whether an elevated (HIGH integrity) game can actually be injected under
   * the account this app is running as.
   *
   * @returns An {@link ElevatedInjectionCapability} describing what's
   * missing when elevated injection isn't currently possible.
   * @throws {@link UtilityApiError}
   *
   * @remarks
   * `supported` is `false` with reason `'account-cannot-elevate'` on a
   * standard user account: Windows gives a uiAccess helper launched from such
   * an account a MEDIUM+16 integrity token, which cannot get a dll mapped
   * into an elevated game. The only workarounds are running the game
   * un-elevated, granting the account administrator rights, or installing the
   * elevation broker via `installElevationBroker()`.
   *
   * @example
   * ```ts
   * const capability = await api.canInjectElevated();
   * if (!capability.supported) {
   *   console.warn('Cannot inject elevated games:', capability.reason);
   * }
   * ```
   */
  canInjectElevated?(): Promise<ElevatedInjectionCapability>;

  /**
   * Installs the elevated injection broker: a LocalSystem service that
   * injects into elevated games for accounts that cannot reach HIGH
   * integrity, which is the only way an app running under a standard user
   * account can overlay an elevated game. Prompts for UAC once.
   *
   * Calling it again updates an installed broker, and prompts again. Do that
   * when `canInjectElevated()` reports `brokerUpdateAvailable`.
   *
   * @throws {@link UtilityApiError} `exitCode 1223` — user cancelled the UAC prompt (ERROR_CANCELLED)
   * @throws {@link UtilityApiError} any other `exitCode` — installation failed
   * @throws {@link UtilityApiError} no `exitCode` — the call failed before the installer ran
   *
   * @remarks
   * The service stays registered until `uninstallElevationBroker()` removes
   * it, so the app's uninstaller must call that.
   *
   * @returns Resolves when installation completes.
   */
  installElevationBroker?(): Promise<void>;

  /**
   * Stops and removes the elevation broker service. Prompts for UAC once.
   * Succeeds when the service is already absent.
   *
   * @throws {@link UtilityApiError} `exitCode 1223` — user cancelled the UAC prompt (ERROR_CANCELLED)
   * @throws {@link UtilityApiError} any other `exitCode` — removal failed
   * @throws {@link UtilityApiError} no `exitCode` — the call failed before the uninstaller ran
   *
   * @returns Resolves when removal completes.
   */
  uninstallElevationBroker?(): Promise<void>;

  /**
   * Enables recording of Vulkan games, and the overlay's best support for
   * them. Without it a Vulkan game can record a black video, and the overlay
   * makes the game rebuild its swap chain when it attaches (a short hitch),
   * or cannot draw at all in a game that does not rebuild it.
   *
   * Needed if your app records games or shows the overlay in games. The
   * registration stays in place across restarts and app updates, so your app
   * needs to make it only once: check `getVulkanLayerStatus()` when your app
   * starts and call this only when `registered` is `false`. The utility keeps
   * the registered layer up to date on every start. ow-electron apps share
   * the layer. The call shows no prompt, and calling it again is harmless.
   *
   * @throws {@link UtilityApiError} setup failed - log `err.message`
   *
   * @remarks
   * Games that run as administrator are covered only after the call has been
   * made once while your app runs as administrator. When your app runs as
   * administrator and {@link VulkanLayerStatus.coversElevatedGames} is
   * `false`, call it again.
   *
   * @example
   * ```ts
   * // runningAsAdmin: whether your app runs as administrator right now
   * try {
   *   const status = await api.getVulkanLayerStatus();
   *   if (!status.registered || (runningAsAdmin && !status.coversElevatedGames)) {
   *     await api.registerVulkanLayer();
   *   }
   * } catch (err) {
   *   console.error('Vulkan layer setup failed:', (err as UtilityApiError).message);
   * }
   * ```
   */
  registerVulkanLayer?(): Promise<VulkanLayerStatus>;

  /**
   * Undoes `registerVulkanLayer()` for your app. Other ow-electron apps are
   * not affected.
   *
   * @throws {@link UtilityApiError} not running as administrator - nothing was changed; call again as administrator
   *
   * @remarks
   * If your app registered it while running as administrator, this call needs
   * administrator rights too. Without them it fails and changes nothing; call
   * it again as administrator.
   *
   * @returns Resolves when done.
   */
  unregisterVulkanLayer?(): Promise<void>;

  /**
   * Whether `registerVulkanLayer()` is in effect for your app.
   */
  getVulkanLayerStatus?(): Promise<VulkanLayerStatus>;

  /**
   * Fires when a tracked game is launched.
   *
   * @param eventName - The name of the event ('game-launched').
   * @param listener - A callback that receives the `GameInfo` of the launched game.
   * @returns The current instance for method chaining.
   */
  on(eventName: 'game-launched', listener: (gameInfo: GameInfo) => void): this;

  /**
   * Fires when a tracked game is exited.
   *
   * @param eventName - The name of the event ('game-exit').
   * @param listener - A callback that receives the `GameInfo` of the exited game.
   * @returns The current instance for method chaining.
   */
  on(eventName: 'game-exit', listener: (gameInfo: GameInfo) => void): this;
}
