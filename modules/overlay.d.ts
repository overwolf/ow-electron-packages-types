/**
 * APIs for controlling and creating overlays in games. Overlay is the ability to show windows on top of the current game window.
 * 
 * ## Standard mode
 * Standard mode is used in games where the mouse is visible while playing the game. For example, in MOBA games such as League of Legends, Dota 2, and others, the mouse cursor is visible during gameplay, and therefore you are able to interact with the app windows without the need to pull keyboard and mouse focus input from the game.
* 
* ## Exclusive mode
* Exclusive mode is used in games where the mouse is not visible while playing the game. For example, in FPS games such as Apex Legends, Fortnite and others, the mouse cursor is not visible during gameplay, so the only way to interact with the Overwolf app window is by entering exclusive mode. This will show a semi-transparent window overlaid on the game window and doesn't allow keyboard or mouse input to pass into the game.
 * 
 * @packageDocumentation
 */

// -----------------------------------------------------------------------------
// ow-electron packages
/**
 * Information about a running game process.
 *
 * This type is used to describe data related to a running game process,
 * such as its PID, execution path, and other process attributes.
 *
 */
type GameProcessInfo = {
  /**
   * The process ID (PID) of the game, if available.
   */
  pid?: number;

  /**
   * The full file system path to the game's executable.
   */
  fullPath: string;

  /**
   * The command line used to start the game process, if available.
   */
  commandLine?: string;

  /**
   * Indicates if the game process is running in 32-bit mode.
   */
  is32Bit?: boolean;

  /**
   * Indicates if the game process is running with elevated (administrator) privileges.
   */
  isElevated?: boolean;
};


// -----------------------------------------------------------------------------
/**
 * Information about a detected or running game.
 */
type GameInfo = {
  /**
   * The running game's ID as declared by the gameslist.
   * For example: League of Legends game id is: 5426
   */
  id: number;

  /**
   * The running game's class ID as declared by the gameslist.
   * For example: League of Legends game class id is: 54261
   */
  classId: number;
  
  /**
   * Name of the detected or running game.
   */
  name: string;

  /**
   * Indicates if the game supports Overlay.
   */
  supported: boolean;

  /**
   * `GameProcessInfo` type.
   */
  processInfo?: GameProcessInfo;

  /**
   * Gameslist flags associated with the game.
   */
  flags?: any;

  /**
   * Detected type. 
   * `Game`&mdash;detected as a game.
   * `Launcher`&mdash;detected as a launcher of the game.
   */
  type: 'Game' | 'Launcher';
};



// -----------------------------------------------------------------------------
/**
 * Type of the detected game.
 *
 * Used to differentiate whether the currently tracked process
 * is a game, a game launcher, or undefined.
 *
 * @example
 * ```ts
 * function handleType(type: GameInfoType) {
 *   if (type === 'Game') {
 *     // Launch overlay
 *   } else if (type === 'Launcher') {
 *     // Track launcher status only
 *   }
 * }
 * ```
 */
type GameInfoType = 'Game' | 'Launcher' | undefined;



/**
 * Information about a game installed on the user's system.
 *
 * Includes:
 * - The Game's ID.
 * - Installation path and install folder.
 * - Steam store ID (if installed via Steam).
 * - Epic Games store ID (if installed via Epic Games Launcher).
 * - Name of the game.
 * - Type (`game` or `launcher`).
 * - Overlay support status.
 *
 */
type InstalledGameInfo = {
  /**
   * The game's ID as declared by the gameslist.
   */
  id: number;

  /**
   * The full file system path to the game's installation directory.
   */
  path?: string;

  /**
   * The root folder where the game is installed.
   * (when detected from a game launcher, such as Steam or Epic)
   */
  installFolder?: string;

  /**
   * The game's Steam store ID.
   */
  steamId?: number;

  /**
   * The game's Epic Games store ID.
   */
  epicId?: string;

  /**
   * The game's Ubisoft Connect ID.
   *
   * Ubisoft Connect can also record a copy bought on another store, so a
   * `scan()` entry with a `steamId` or `epicId` is that store's copy even when
   * it has a `uplayId`. One with only a `uplayId` is usually a Ubisoft Connect
   * copy.
   *
   * @since 2.10.11
   */
  uplayId?: string;

  /**
   * Name of the game.
   */
  name?: string;

  /**
   * `GameInfoType`&mdash;type of the detected game.
   */
  type?: GameInfoType,

  /**
   * Indicates if the game supports Overlay.
   */
  supported?: boolean; 
}




// -----------------------------------------------------------------------------
/**
 * Filter object for game overlays.
 *
 * Used to specify which games to include or exclude from overlay tracking.
 */
interface GamesFilter {
  /**
   * Include tracking of unsupported overlay games. (Default: false)
   */
  includeUnsupported?: boolean;

  /**
   * Array of game IDs to track.
   * 
   * If `null` or empty, filters all games.
   */
  gamesIds?: number[];

  /**
   * Include all games in the overlay tracking.
   */
  all?: boolean;
}



/**
 * Type of input passthrough behavior for overlay windows.
 *
 * - `noPassThrough`&mdash;All input will be handled by the window and blocked from the game (Default).
 * - `PassThrough`&mdash;All input will be passed through to the game.
 * - `passThroughAndNotify`&mdash;All input will be passed through to the game, and the window will be notified of the input events.
 */
type PassthroughType = "noPassThrough" | "passThrough" | "passThroughAndNotify";



/**
 * Type of overlay window stacking behavior.
 *
 * Used to control the z-order (stacking order) of the overlay window relative to other windows.
 *
 * - `default`&mdash;Bring to front the currently focused overlay window.
 * - `topMost`&mdash;Set the overlay window to the top most position, above all other windows.
 * - `bottomMost`&mdash;Set the overlay window to the bottom most position, below all other windows.
 *
 */
type ZOrderType = "default" | "topMost" | "bottomMost";



/**
 * Which GPU Windows should run this application on.
 *
 * - `default`&mdash;No preference is recorded; Windows decides (normally the adapter driving the primary display).
 * - `highPerformance`&mdash;Pin the application to the high-performance (usually discrete) adapter.
 *
 * @see {@link IOverwolfOverlayApi.setGpuPreference}.
 *
 * @since 2.0.5
 */
type GpuPreference = "default" | "highPerformance";

/**
 * Why the shared-texture rendering path cannot be used with the current game.
 *
 * - `unsupportedGraphicsApi`&mdash;The game's graphics API cannot composite GPU textures
 *   (D3D9 / Vulkan, or OpenGL on a GPU driver without `WGL_NV_DX_interop2`). Nothing to
 *   fix; the overlay uses the CPU copy path for this game.
 * - `gpuAdapterMismatch`&mdash;The game renders on a different GPU adapter than Chromium,
 *   and a shared texture handle can only be opened on the adapter that created it. Fixable
 *   with {@link IOverwolfOverlayApi.setGpuPreference} and an application restart, or from
 *   the first launch with Chromium's `force_high_performance_gpu` switch (see
 *   {@link IOverwolfOverlayApi.setGpuPreference}).
 * - `copyFailure`&mdash;The game repeatedly failed to open the shared texture handles it
 *   received in-game. The overlay retried, then fell back to the CPU copy path.
 *   {@link IOverwolfOverlayApi.setGpuPreference} may help when the root cause is
 *   adapter-related.
 * - `handleTransportBlocked`&mdash;The GPU textures could not be handed to the game process
 *   at all. Nothing the application can do; the overlay uses the CPU copy path for this game.
 *
 * @see {@link IOverwolfOverlayApi.on} `shared-texture-unavailable`.
 *
 * @since 2.0.5
 */
type SharedTextureUnavailableReason =
  | "unsupportedGraphicsApi"
  | "gpuAdapterMismatch"
  | "copyFailure"
  | "handleTransportBlocked";



/**
 * Overlay configuration options for creating or modifying an overlay window.
 *
 * Control over:
 * - Input passthrough behavior.
 * - Overlay window stacking behavior.
 * - Keyboard input interception.
 *
 * @example
 * ```ts
 * const options: OverlayOptions = {
 *   passthrough: 'noPassThrough',
 *   zOrder: 'default',
 *   ignoreKeyboardInput: false
 * };
 * ```
 */
interface OverlayOptions {
  /**
   * Controls how input is handled by the overlay window.
   * @default 'noPassThrough'
   * @see {@link PassthroughType}.
   *
   */
  passthrough?: PassthroughType;

  /**
   * Controls the z-order (stacking order) of the overlay window.
   * @default 'default'
   * @see {@link ZOrderType}.
   */
  zOrder?: ZOrderType;

  /**
   * Controls whether the overlay intercepts keyboard input.
   *
   * `true`&mdash;the overlay won't intercept keyboard input.
   * @default false
   */
  ignoreKeyboardInput?: boolean;

  /**
   * When `true`, the overlay window is strictly confined to the game window boundaries.
   *
   * This prevents the overlay from being moved outside the game window area.
   * @default false
   * 
   * @since 1.9.0
   */
  strictToGameWindow?: boolean;

  /**
   * `true`&mdash;calling `focus()` on the window's `BrowserWindow` moves
   * keyboard input from the game to the window, like
   * {@link OverlayBrowserWindow.requestFocus}.
   *
   * By default `focus()` (and `show()`) never take keyboard input from the
   * game: they only move focus between overlay windows, or work while the game
   * is in exclusive mode. `show()` keeps that behavior even when this option is
   * `true`; call `focus()` after `show()` to take the keyboard.
   *
   * When the request is not allowed (see
   * {@link OverlayBrowserWindow.requestFocus}), `focus()` falls back to its
   * default behavior. When `gameInputInfo.canInterceptInput` is `false` (the
   * game hides its cursor), call {@link IOverwolfOverlayApi.enterExclusiveMode}
   * first; `focus()` then takes the keyboard while exclusive mode is on.
   *
   * @default false
   *
   * @since 2.6.6
   */
  takeFocusFromGame?: boolean;
}



/**
 * Configuration options for an overlay window.
 *
 * Used at creation time to define the overlay window's behavior and appearance.
 * Extends:
 * - Standard Electron `BrowserWindowConstructorOptions`.
 * - Overlay specific behaviors using `OverlayOptions`.
 */
interface OverlayWindowOptions
  extends BrowserWindowConstructorOptions,
    OverlayOptions {
  /**
   * Unique name (id) for the window.
   */
  name: string;

  /**
   * `true`&mdash;disables hardware (GPU) acceleration for this overlay window
   * only, rendering it via software (CPU) compositing. Unlike
   * `app.disableHardwareAcceleration()`, this is scoped to the single window and
   * does not affect the rest of the application.
   *
   * Note: shared-texture windows require hardware acceleration to be enabled.
   * Disabling it turns off the GPU-backed shared-texture path, so this option is
   * incompatible with (and ignored for) windows that render via a shared
   * texture.
   *
   * Requires ow-electron >= 39.8.10; ignored on earlier versions.
   *
   * @default false
   *
   * @see {@link https://www.electronjs.org/docs/latest/tutorial/offscreen-rendering#software-output-device | Software output device}
   *
   * @since 1.13.20
   */
  disableHardwareAcceleration?: boolean;

  /**
   * ⚠️ BETA &mdash; this option is experimental and its behavior may change in
   * a future release.
   *
   * `true`&mdash;renders this overlay window through a GPU shared texture
   * instead of copying pixels through shared memory on every paint. The overlay
   * forwards the GPU texture handle directly to the injected game process, which
   * composites it without any CPU-side pixel copy, significantly lowering
   * per-frame CPU overhead.
   *
   * Requires hardware acceleration to be enabled and the shared-texture path to
   * be usable with the current game (see
   * {@link GameWindowInfo.isSharedTextureAvailable}). The flag is silently
   * ignored when either condition is not met, falling back to the
   * shared-memory (CPU copy) path.
   *
   * There is no need to wait for {@link GameWindowInfo.isSharedTextureAvailable} before
   * creating the window. While the game's support is still unknown the window starts on the
   * shared-texture path, and switches to the CPU copy path if the game turns out not to
   * support it.
   *
   * The rendering path follows the active game: when the overlay moves to a
   * different game, a shared-texture window automatically falls back to the
   * shared-memory (CPU copy) path on a game that does not support shared
   * texture, and restores the shared-texture path on a game that does — so the
   * window stays visible on every game.
   *
   * Hit testing differs from the CPU copy path, which lets mouse events over
   * fully transparent pixels through to the game. A shared-texture window is
   * hit-tested on its whole bounding rectangle: it captures every mouse event
   * inside its bounds, and a click anywhere in them focuses it in-game. For a
   * large, mostly transparent window, set `passthrough` to
   * `'passThroughAndNotify'` (see {@link PassthroughType}) so the game keeps
   * receiving mouse and keyboard input while the window still gets the
   * events; add `ignoreKeyboardInput` when the window should not receive keys.
   *
   * @default false
   *
   * @see {@link https://dev.overwolf.com/ow-electron/reference/examples/overlay | Overlay examples}
   *
   * @since 2.0.2
   */
  useSharedTexture?: boolean;

  /**
   * Enables Chromium process isolation (sandboxing).
   * Used to enforce stricter security policies or prevent resource sharing between renderer processes.
  */
  enableIsolation?:boolean;

  /**
   * `true`&mdash;the overlay window will be DPI aware (Main monitor DPI).
   *
   * This allows the overlay to scale correctly on high DPI displays.
   * @default false
   * 
   * @since 1.7.0
  */
  dpiAware?: boolean;
}

/**
 * Represents an overlay hotkey configuration.
 *
 * Defines:
 * - Unique name.
 * - Main keycode.
 * - Optional modifier keys.
 * - Passthrough behavior.
 *
 * @example
 * ```ts
 * const screenshotHotkey: IOverlayHotkey = {
 *   name: 'take-screenshot',
 *   keyCode: 80, // p
 *   modifiers: { ctrl: true, alt: true },
 *   passthrough: false
 * };
 *
 * // Since 1.13.3: use W3C KeyboardEvent.code strings (preferred, layout-independent)
 * const toggleHotkey: IOverlayHotkey = {
 *   name: 'toggle',
 *   keyCode: 'KeyF',
 *   modifiers: { ctrl: true, custom: 'Tab' },
 *   passthrough: true
 * };
 *
 * // Since 2.6.3: modifier keys alone (no keyCode)
 * const talkHotkey: IOverlayHotkey = {
 *   name: 'talk',
 *   modifiers: { ctrl: true },
 *   passthrough: true
 * };
 * ```
 */
interface IOverlayHotkey {
  /**
   * Unique name of the hotkey.
   */
  name: string;

  /**
   * Primary key code for the hotkey.
   *
   * Accepts a numeric Windows Virtual-Key (VK) code or a W3C {@link https://www.w3.org/TR/uievents-code/ | KeyboardEvent.code}
   * string (e.g. `'KeyF'`, `'F10'`, `'ArrowUp'`).
   *
   * @remarks
   * Numeric VK codes are layout-dependent — the same physical key produces a different
   * VK number on non-QWERTY keyboards. Passing a `KeyboardEvent.code` string identifies
   * the physical key unambiguously regardless of the user's keyboard layout.
   *
   * String values are resolved to VK codes at registration time. An unrecognized string
   * throws immediately so misconfigured hotkeys are caught early.
   *
   * **Supported string codes include:** `KeyA`–`KeyZ`, `Digit0`–`Digit9`,
   * `F1`–`F24`, `Numpad0`–`Numpad9`, `ArrowUp`/`Down`/`Left`/`Right`, `Tab`, `Enter`,
   * `Space`, `Backspace`, `Delete`, `Escape`, `Home`, `End`, `PageUp`, `PageDown`,
   * `ShiftLeft`/`Right`, `ControlLeft`/`Right`, `AltLeft`/`Right`, `Backquote`,
   * `Minus`, `Equal`, `BracketLeft`/`Right`, `Semicolon`, `Quote`, `Comma`,
   * `Period`, `Slash`, `Backslash`, and media/browser/launch keys.
   *
   * @throws `Error('Unknown hotkey code: "<value>". Pass a valid KeyboardEvent.code string…')`
   * thrown at registration time when the string does not map to a known VK code.
   * Validate the string before calling `register` if the value comes from user input.
   *
   * Since 2.6.3 `keyCode` may be omitted to make a hotkey of the `ctrl`, `alt`
   * and/or `shift` modifiers alone (either left or right key). Registering a
   * hotkey with neither a `keyCode` nor one of these modifiers throws.
   *
   * @example
   * ```ts
   * // Preferred: physical key position, layout-independent
   * api.hotkeys.register({ name: 'toggle', keyCode: 'KeyF' }, callback);
   *
   * // With modifier using string code
   * api.hotkeys.register({
   *   name: 'screenshot',
   *   keyCode: 'KeyP',
   *   modifiers: { ctrl: true }
   * }, callback);
   *
   * // Legacy: numeric VK code (still valid)
   * api.hotkeys.register({ name: 'toggle-legacy', keyCode: 70 }, callback);
   *
   * // Throws at registration — unknown string
   * api.hotkeys.register({ name: 'bad', keyCode: 'Bogus' }, callback);
   * // Error: Unknown hotkey code: "Bogus". Pass a valid KeyboardEvent.code string…
   *
   * // Since 2.6.3: Ctrl alone (left or right)
   * api.hotkeys.register({ name: 'talk', modifiers: { ctrl: true } }, callback);
   * ```
   */
  keyCode?: number | string;

  /**
   * Modifier keys that must be pressed along with the main key.
   */
  modifiers?: {
    /**
     * Used for `alt` key.
     */
    alt?: boolean;
    /**
     * Used for `ctrl` key.
     */
    ctrl?: boolean;
    /**
     * Used for `shift` key.
     */
    shift?: boolean;
    /**
     * Custom key binding. Accepts a numeric Windows Virtual-Key code or,
     * since 1.13.3, a W3C `KeyboardEvent.code` string (same format as
     * `keyCode`).
     */
    custom?: number | string;
    /**
     * Use for the `windows` or `command` key.
     */
    meta?: boolean;
  };

  /**
   * Controls whether the hotkey will be passed through to the underlying game.
   *
   * - If `true`, the hotkey will be captured by the overlay and pass to the game.
   * - If `false`, the hotkey will be captured exclusively by the overlay.
   *
   * @default false
   */
  passthrough?: boolean;
}




/**
 * Configuration options for controlling the type of overlay we inject.
 *
 * @example
 * ```ts
 * const options: GameLaunchEventOptions = {
 *   forceOOPO: true,
 *   forceOOPOMixedMode: true
 * };
 * ```
 * 
 * @see {@link GameLaunchEvent}.
 * @since 1.8.0
 */
export interface GameLaunchEventOptions {
  /**
   * Force OOPO mode (when OOPO is false in game list).
   * @default false
   */
  forceOOPO?: boolean;

  /**
   * Force OOPO mixed-mode mouse control.
   * 
   * Used for debugging or enabling hybrid input behavior in games that don't support it.
   * @default false
   */
  forceOOPOMixedMode?: boolean;
}



/**
 * Event fired when a game is launched.
 *
 * Provides handlers to inject or dismiss the overlay at game detection.
 *
 * @example
 * ```ts
 * overlay.on('game-launched', (event, gameInfo) => {
 *   if (gameInfo.isSupported) {
 *     event.inject(); // Inject overlay immediately
 *   } else {
 *     event.dismiss(); // Skip unsupported games
 *   }
 * });
 * ```
 */
interface GameLaunchEvent {
  /**
   * Inject the overlay into the game.
   * @param options - Injection of configuration options.
   * @see {@link GameLaunchEventOptions}.
   * @since 1.8.0.
   */
  inject: (options?: GameLaunchEventOptions) => void;

  /**
   * Dismiss the overlay. Used to skip injection if the detected game doesn't meet the required conditions.
   */
  dismiss: () => void;
}


/**
 * Represents an overlay window instance.
 *
 * Wraps an Electron `BrowserWindow` with metadata and configuration specific to the overlay:
 * - Name.
 * - ID.
 * - Display behavior.
 * 
 */
export interface OverlayBrowserWindow {
  window: BrowserWindow;
  
  /**
   * Overlay specific configuration options used when this window was created.
   * @see {@link OverlayOptions}.
   */
  readonly overlayOptions: OverlayOptions;
  
  /**
   * Unique name for the overlay window.
   */
  readonly name: string;
  /**
   * ID assigned to the overlay window.
   */
  readonly id: number;

  /**
   * The window DPI in percentage (1.25 = 125%).
   */
  readonly scaleFactor: number;

  /**
   * Initiates dragging of the overlay window.
   *
   * Works only when the window is both visible and focused.
   * Triggered by the `mousedown` event on the overlay window.
   *
   * You can achieve the same behavior by applying
   * the CSS property `-webkit-app-region: drag` to the draggable element.
   *
   * @example
   * ```ts
   * renderer:
   * 
   * 
   * 
   * const startDraggingButton = document.getElementById("startDragging");
   * startDraggingButton.addEventListener("mousedown", () => {
   *   ipcRenderer.send('startDraggingOsr');
   * });
   *
   * main:
   *  
   *   
   *  
   * ipcMain.on('startDraggingOsr', (e) => {
   *   const overlayWindow = this.overlayApi.fromWebContents(e.sender);
   *   if (!overlayWindow) {
   *     return;
   *   }
   *   overlayWindow.startDragging();
   * });
   * ```
   */
  startDragging(): void;

  /**
   * Asks to move keyboard input from the game to this window, so the user can
   * type without clicking the window first (for example, a search box opened
   * from a hotkey).
   *
   * The window takes the keyboard only when it is visible, does not use
   * `ignoreKeyboardInput` or `passthrough: 'passThrough'`, and either the game
   * is in exclusive mode, or the game window has focus and its cursor can be
   * controlled (`gameInputInfo.canInterceptInput` is `true`). Otherwise the
   * request is ignored.
   *
   * When `gameInputInfo.canInterceptInput` is `false` (the game hides its
   * cursor), call {@link IOverwolfOverlayApi.enterExclusiveMode} first; the
   * request then works while exclusive mode is on.
   *
   * The window's `focus` event fires when it gets keyboard input. Keyboard
   * input returns to the game when the window is hidden or closed, when
   * `blur()` is called on its `BrowserWindow`, or when the user clicks the
   * game.
   *
   * @example
   * ```ts
   * overlay.hotkeys.register(
   *   { name: 'search', keyCode: 'KeyS', modifiers: { alt: true } },
   *   (hotkey, state) => {
   *     if (state !== 'pressed') return;
   *     searchWindow.window.show();
   *     searchWindow.requestFocus();
   *   },
   * );
   * ```
   *
   * @since 2.6.6
   */
  requestFocus(): void;

}

/**
 * Error handler for the overlay injection process.
 * 
 * Used in event callbacks or API responses to describe issues
 * preventing successful injection into a game.
 * 
 */
interface InjectionError {
  error: string;
}

/**
 * Information about a running game's window.
 * 
 * Used to determine:
 * - Window size.
 * - Window focus.
 * - Graphics API used by the game.
 * - Screen display information.
 * - Bounding rectangle of the game window.
 *
 * Not available at injection time: the injected client reports the window only once the
 * game's graphics device initializes, a few seconds after `game-injected`. Until then
 * {@link ActiveGameInfo.gameWindowInfo} is `undefined`. The first `game-window-changed`
 * event delivers it and is the earliest point where every field below holds a real value.
 *
 * @example
 * ```ts
 * overlay.on('game-window-changed', (windowInfo, gameInfo, reason) => {
 *   if (windowInfo.focused) {
 *     console.log(`Game window is focused. Size: ${windowInfo.size.width}x${windowInfo.size.height}`);
 *   }
 * });
 * ```
 */
interface GameWindowInfo {
  /**
   * The dimensions of the game window.
   */
  readonly size: Size;

  /**
   * The native window handle (HWND) of the game window.
   */
  readonly nativeHandle: number;

  /**
   * Indicates if the game window is currently in focus.
   */
  readonly focused: boolean;

  /**
   * The graphics API used by the game (e.g., Direct3D 9, 11, 12, Vulkan).
   */
  readonly graphics: 'd3d9' | 'd3d12' | 'd3d11' | 'vulkan' | string | undefined;

  /** Display information for the screen on which the game window resides.
   *  @since 1.5.11.
   */
  readonly screen?: Display;

  /**
   * The bounding rectangle of the game window in the screen's coordinates.
   *
   * For example: `bounds: { x: 100, y: 100, width: 800, height: 600 }`
   *
   * Means the game window is positioned at (100, 100) on the screen and has a size of 800x600 pixels.
   * @since 1.5.11.
   */
  readonly bounds?: Rectangle;

  /**
   * Indicates if the game is currently running in fullscreen exclusive mode.
   *
   * Relevant only for OOPO games.
   * @since 1.9.0
   */
  readonly isFullscreen?: boolean;

  /**
   * Indicates if fullscreen rendering is disabled.
   *
   * Relevant only for OOPO games.
   * @since 1.9.0
   */
  readonly isOOPOFullscreenRenderingDisabled?: boolean;

  /**
   * Indicates whether the game's **graphics API** supports shared-texture (GPU) overlay
   * rendering: `true` for D3D11 / D3D12, and for OpenGL when the GPU driver supports
   * `WGL_NV_DX_interop2`; `false` for D3D9 / Vulkan and for OpenGL without it.
   *
   * This is a capability probe only &mdash; to decide whether the path can actually be used
   * on this machine, gate on {@link GameWindowInfo.isSharedTextureAvailable} instead.
   *
   * `undefined` until the game's graphics device initializes, a few seconds after
   * `game-injected`; the first `game-window-changed` event carries the resolved value.
   *
   * @since 2.0.0
   */
  readonly isSharedTextureSupported?: boolean;

  /**
   * Indicates whether shared-texture (GPU) overlay rendering can actually be used with this
   * game.
   *
   * Not a precondition for creating a window: a `useSharedTexture` window may be created
   * before this value resolves, and the overlay corrects the rendering path on its own. Read
   * it to observe the outcome, or to branch when the window behaves differently on each path.
   *
   * `true` when the game's graphics API supports it
   * ({@link GameWindowInfo.isSharedTextureSupported}), no GPU adapter mismatch was detected,
   * **and** the path was not abandoned after repeated in-game copy failures. When it is
   * `false`, the `shared-texture-unavailable` event names the reason. It can therefore turn
   * `false` mid-game: the copy-failure verdict is reached only after frames were sent and
   * repeatedly failed to draw.
   *
   * `undefined` until the game's graphics device initializes, a few seconds after
   * `game-injected`; the first `game-window-changed` event carries the resolved value.
   *
   * @see {@link https://dev.overwolf.com/ow-electron/reference/examples/overlay | Overlay examples}
   *
   * @since 2.0.5
   */
  readonly isSharedTextureAvailable?: boolean;
}

/**
 * State of input handling between the game and the overlay system.
 * 
 * Used for determining whether the overlay can intercept input events,
 * or whether it has fully taken control over user input in exclusive mode.
 *
 * @example
 * ```ts
 * overlay.on('game-input-interception-changed', (info) => {
 *   if (info.canInterceptInput) {
 *     console.log('Overlay can now intercept input.');
 *   }
 * });
 * ```
 */
interface GameInputInterception {
  /**
   * Can the overlay window intercept input.
   */
  readonly canInterceptInput?: boolean;
  /**
   * Is the overlay currently in exclusive input mode.
   */
  readonly exclusiveMode?: boolean;
}


/**
 * Info about the currently running game.
 *
 * Combines general game metadata, window information, and input interception state,
 * allowing the overlay to assess readiness and manage behavior accordingly.
 *
 * @example
 * ```ts
 * const activeGameInfo = overlay.getActiveGameInfo();
 * if (activeGameInfo?.gameInfo) {
 *   console.log(`The active game is ${activeGameInfo.gameInfo.title}`);
 * }
 * ```
 */
interface ActiveGameInfo {
  /**
   * Information about the currently running game.
   * @see {@link GameInfo}.
   */
  readonly gameInfo: GameInfo;
  /**
   * Window-specific details for the running game.
   *
   * `undefined` between injection and the first `game-window-changed` event: the injected
   * client reports the window only once the game's graphics device initializes.
   *
   * @see {@link GameWindowInfo}.
   */
  readonly gameWindowInfo: GameWindowInfo;
  /**
   * Input interception state between the overlay and the game.
   * @see {@link GameInputInterception}.
   */
  readonly gameInputInfo: GameInputInterception;
}

/**
 * Reason for a game window update event.
 * 
 * Used in callbacks where the overlay needs to respond to
 * changes in the game window's state, such as resizing or focus change.
 *
 * ```ts
 * overlay.on('game-window-changed', (window, game, reason) => {
 *   if (reason === 'resized') {
 *     console.log('Game window was resized.');
 *   }
 * });
 * ```
 */
type GameWindowUpdateReason = undefined | 'resized' | 'focus';

/**
 * Indicates the state of a hotkey event.
 * 
 * @example
 * ```ts
 * function handleHotkey(state: HotkeyState) {
 *   if (state === 'pressed') {
 *     console.log('Hotkey pressed!');
 *   } else {
 *     console.log('Hotkey released.');
 *   }
 * }
 * ```
 */
type HotkeyState = 'pressed' | 'released';



/**
 * Callback for handling hotkey events.
 * 
 * Triggered when a registered overlay hotkey is pressed or released.
 * @param hotKey - The hotkey object containing key code, modifiers, and metadata.
 * @param state - The current state of the hotkey (`pressed` or `released`).
 *
 * @example
 * ```ts
 * const onHotkey: HotkeyCallback = (hotKey, state) => {
 *   if (state === 'pressed' && hotKey.name === 'screenshot') {
 *     captureScreenshot();
 *   }
 * };
 * ```
 */
type HotkeyCallback = (
  hotKey: IOverlayHotkey,
  state: HotkeyState
) => void;

/**
 * Configuration options for entering exclusive input mode in the overlay.
 *
 * These settings control the visual and behavioral aspects of the overlay
 * when it enters exclusive mode, whiche prevents the game from receiving user input.
 */
interface ExclusiveInputOptions {
  /**
   * Exclusive mode FadeIn / FadeOut duration in milliseconds.
   *
   * Use `0` to disable.
   *
   * @default 100
   */
  fadeAnimateInterval?: number;

  /**
   * Exclusive mode overlay background color.
   * 
   * Use `rgba(0,0,0,0)` to disable background color
   *
   * **NOTE**
   * Using an invalid color format (e.g: not `rgba(...)`) will throw an Error.
   * 
   * @default 'rgba(12, 12, 12, , 0.5)'
   */
  backgroundColor?: string;

  /**
   * Move the mouse cursor to the center of the game window when entering
   * exclusive mode.
   *
   * Useful when the game has no visible cursor (e.g. during gameplay), where
   * the cursor would otherwise appear wherever the game last left it.
   *
   * @default false
   * @since 2.0.17
   */
  centerCursor?: boolean;
}



/**
 * Manages the registration, update, and removal of overlay hotkeys.
 *
 * Handling of user-defined or programmatically
 * assigned hotkeys that interact with the overlay during gameplay.
 *
 * Hotkeys are identified by unique names and support modifier keys and passthrough options.
 *
 */
interface IOverlayHotkeys {
  /**
   * Register a new hotkey.
   * 
   * @example
   * ```ts
   * const hotkey: IOverlayHotkey = {
   *   name: 'toggleOverlay',
   *   keyCode: 192, // `
   *   modifiers: { ctrl: true },
   *   passthrough: false
   * };
   *
   * overlay.hotkeys.register(hotkey, (hotKey, state) => {
   *   if (state === 'pressed') {
   *     toggleOverlay();
   *   }
   * });
   * ```
   */
  register(hotKey: IOverlayHotkey, callback: HotkeyCallback): void;

  /**
   * Update an existing hotkey.
   * Return `false` if hotkey doesn't exist.
   * 
   * @example
   * ```ts
   * const updatedHotkey: IOverlayHotkey = {
   *   name: 'toggleOverlay',
   *   keyCode: 192, // `
   *   modifiers: { ctrl: true, alt: true },
   *   passthrough: false
   * };
   *
   * overlay.hotkeys.update(updatedHotkey);
   * ```
   */
  update(hotKey: IOverlayHotkey): boolean;

  /**
   * Clear all hotkeys.
   */
  unregisterAll(): void;

  /**
   * Remove hotkey by name.
   * Return `false` if doesn't exits.
   * 
   * @example
   * ```ts
   * overlay.hotkeys.unregister('toggleOverlay');
   * ```
   */
  unregister(name: string): boolean;

  /**
   * Get all active hotkeys.
   */
  all(): IOverlayHotkey[];
}

/**
 * Why game capture is unavailable.
 *
 * - `noActiveGame`&mdash;no game is injected.
 * - `notInjected`&mdash;the game runs, but the overlay is not hooked into it
 *   (an out-of-process overlay game, or injection has not completed).
 * - `unsupportedGraphicsApi`&mdash;the game renders with an API that has no
 *   capture producer (D3D9).
 * - `producerUnavailable`&mdash;the game's capture producer could not start,
 *   or the game has not presented its first frame yet.
 * - `disabled`&mdash;game capture is turned off on this machine.
 *
 * @see {@link GameCaptureStatus.reason}.
 *
 * @since 2.9.2
 */
type GameCaptureUnavailableReason =
  | "noActiveGame"
  | "notInjected"
  | "unsupportedGraphicsApi"
  | "producerUnavailable"
  | "disabled";

/**
 * Why GPU frames ({@link GameFrame}) cannot be delivered while screenshots
 * and bitmaps still can.
 *
 * - `unsupportedElectron`&mdash;the running ow-electron has no
 *   `sharedTexture` module (it needs 42.7.1 or later).
 * - `gpuAdapterMismatch`&mdash;the game renders on another GPU than
 *   Electron's GPU process, or the match could not be confirmed.
 *
 * @see {@link GameCaptureStatus.gpuFramesUnavailableReason}.
 *
 * @since 2.9.2
 */
type GameFrameUnavailableReason = "unsupportedElectron" | "gpuAdapterMismatch";

/**
 * The `code` of every error a capture method rejects with.
 *
 * @see {@link GameCaptureError}.
 *
 * @since 2.9.2
 */
type GameCaptureErrorCode =
  | "noActiveGame"
  | "captureUnavailable"
  | "invalidOptions"
  | "timeout"
  | "cancelled"
  | "gameExited"
  | "deviceLost"
  | "gpuAdapterMismatch"
  | "unsupportedElectron"
  | "busy"
  | "internal";

/**
 * An `Error` from a capture method. `code` says what failed; the message is
 * for people and may change.
 *
 * @since 2.9.2
 */
interface GameCaptureError extends Error {
  readonly code: GameCaptureErrorCode;
}

/**
 * The capture state of the active game, from
 * {@link IOverwolfOverlayApi.getGameCaptureStatus}.
 *
 * @since 2.9.2
 */
interface GameCaptureStatus {
  /** Whether screenshots and bitmaps can be captured. */
  readonly available: boolean;

  /** Why capture is unavailable; absent when it is available. */
  readonly reason?: GameCaptureUnavailableReason;

  /** How frames reach the overlay: `sharedTexture`, or `none`. */
  readonly route: "sharedTexture" | "none";

  /** The game's graphics API, e.g. `d3d11`, `d3d12`, `vulkan`, `opengl`. */
  readonly graphics?: string;

  /** The size of the game's frames, in pixels. */
  readonly size?: Size;

  /**
   * Whether the game renders HDR. Captures of an HDR game are converted to
   * 8-bit SDR without tone mapping.
   */
  readonly hdr: boolean;

  /** Whether {@link GameFrame}s can be delivered. */
  readonly gpuFramesAvailable: boolean;

  /** Why GPU frames cannot be delivered; absent when they can. */
  readonly gpuFramesUnavailableReason?: GameFrameUnavailableReason;
}

/**
 * Options every capture method takes.
 *
 * @since 2.9.2
 */
interface GameCaptureOptions {
  /**
   * The region to capture, in the game's frame pixels. Clamped to the frame
   * when it extends past an edge. Defaults to the whole frame.
   */
  rect?: Rectangle;

  /**
   * The output size, at most 7680x4320. Defaults to the size of `rect`. The
   * region is scaled with filtering; the aspect ratio is not preserved.
   */
  size?: Size;

  /**
   * How long the call may stay pending, in milliseconds.
   * @default 5000
   */
  timeoutMs?: number;

  /** Cancels a pending call, which then rejects with `cancelled`. */
  signal?: AbortSignal;
}

/**
 * The byte order of a {@link GameBitmap}: four bytes a pixel for `rgba` and
 * `bgra`, one luminance byte (Rec. 709) for `gray8`.
 *
 * @since 2.9.2
 */
type GameBitmapFormat = "rgba" | "bgra" | "gray8";

/**
 * Options of {@link IOverwolfOverlayApi.captureGameBitmap}.
 *
 * @since 2.9.2
 */
interface GameBitmapOptions extends GameCaptureOptions {
  /**
   * @default 'rgba'
   */
  format?: GameBitmapFormat;
}

/**
 * Raw pixels of a game frame, owned by the caller. Alpha is opaque.
 *
 * @since 2.9.2
 */
interface GameBitmap {
  /** `stride * height` bytes, rows top to bottom with no padding. */
  readonly data: Buffer;
  readonly width: number;
  readonly height: number;
  /** Bytes per row: `width` times the bytes per pixel. */
  readonly stride: number;
  readonly format: GameBitmapFormat;
  /** The game's frame counter; equal for captures served from one frame. */
  readonly frameIndex: number;
  /** When the game presented the frame, in microseconds (QPC). */
  readonly timestamp: number;
}

/**
 * The format of a {@link GameFrame}. A `gray8` frame is delivered as NV12:
 * the luma plane holds the gray bytes and the chroma is neutral.
 *
 * @since 2.9.2
 */
type GameFrameFormat = "bgra" | "rgba" | "gray8";

/**
 * Options of {@link IOverwolfOverlayApi.captureGameFrame}.
 *
 * @since 2.9.2
 */
interface GameFrameOptions extends GameCaptureOptions {
  /**
   * @default 'bgra'
   */
  format?: GameFrameFormat;
}

/**
 * The color space of a gray (NV12) {@link GameFrame}: full-range luma.
 *
 * @since 2.9.2
 */
interface GameFrameColorSpace {
  readonly primaries: "bt709";
  readonly transfer: "srgb";
  readonly matrix: "bt709";
  readonly range: "full";
}

/**
 * A GPU texture shared with Electron. Pass it unchanged as `textureInfo` to
 * `sharedTexture.importSharedTexture` (ow-electron 42.7.1 or later).
 *
 * @since 2.9.2
 */
interface GameFrameTextureInfo {
  /** `nv12` for a `gray8` frame. */
  readonly pixelFormat: "bgra" | "rgba" | "nv12";
  /** Set for an `nv12` frame. */
  readonly colorSpace?: GameFrameColorSpace;
  /** The texture size; rounded down to even for an `nv12` frame. */
  readonly codedSize: Size;
  readonly visibleRect: Rectangle;
  /** When the game presented the frame, in microseconds (QPC). */
  readonly timestamp: number;
  readonly handle: { readonly ntHandle: Buffer };
}

/**
 * A game frame as a GPU texture, importable with Electron's `sharedTexture`
 * module. The texture stays the frame's until it is released, so release
 * every frame: an unreleased frame keeps a pool texture busy, and a stream
 * stops delivering once `maxPendingFrames` are unreleased.
 *
 * **Release contract:** release only after the GPU work that read the texture
 * has completed. In a renderer that draws it with WebGPU, await
 * `device.queue.onSubmittedWorkDone()` before calling the imported texture's
 * `release()`: on ow-electron 44.11 `release()` does not wait for WebGPU,
 * and an earlier release lets the next frame overwrite the texture while it
 * is still being read.
 *
 * @since 2.9.2
 */
interface GameFrame {
  readonly textureInfo: GameFrameTextureInfo;

  /** The game's frame counter. */
  readonly frameIndex: number;

  /** The region of the game's frame this texture was taken from. */
  readonly sourceRect: Rectangle;

  /** Whether the frame has been released. */
  readonly released: boolean;

  /**
   * Returns the texture to the overlay. Idempotent. A frame that is garbage
   * collected unreleased is released then, but do not rely on it.
   */
  release(): void;

  /**
   * Imports the texture with `sharedTexture.importSharedTexture`, releasing
   * this frame once every process has released the import. Returns Electron's
   * `SharedTextureImported`; name it as the type argument when your typings
   * have it: `frame.importSharedTexture<Electron.SharedTextureImported>()`.
   *
   * @throws A {@link GameCaptureError} with code `unsupportedElectron` or
   *   `gpuAdapterMismatch` (the GPU process restarted on another adapter), or
   *   `internal` when the frame is already released.
   */
  importSharedTexture<T = { release(): void }>(): T;
}

/**
 * Options of {@link IOverwolfOverlayApi.startGameFrameCapture}.
 *
 * @since 2.9.2
 */
interface GameFrameCaptureOptions
  extends Omit<GameFrameOptions, "timeoutMs" | "signal"> {
  /**
   * Frames per second, 1 to 60.
   * @default 30
   */
  frameRate?: number;

  /**
   * Unreleased frames the stream may hold, 1 to 8. Once reached, frames are
   * dropped until one is released.
   * @default 3
   */
  maxPendingFrames?: number;
}

/**
 * Why a {@link GameFrameCapture} ended.
 *
 * - `stopped`&mdash;`stop()` was called.
 * - `gameExited`&mdash;the game exited.
 * - `deviceLost`&mdash;the game's or the overlay's GPU device was lost, or
 *   the game's capture producer stopped.
 * - `disabled`&mdash;the game's capture producer is incompatible.
 *
 * @since 2.9.2
 */
type GameFrameCaptureStopReason =
  | "stopped"
  | "gameExited"
  | "deviceLost"
  | "disabled";

/**
 * Counters of a {@link GameFrameCapture}.
 *
 * @since 2.9.2
 */
interface GameFrameCaptureStats {
  /** Frames emitted. */
  readonly delivered: number;
  /** Frames skipped because `maxPendingFrames` were unreleased. */
  readonly dropped: number;
  /** Frames emitted and not yet released. */
  readonly pending: number;
}

/**
 * A stream of {@link GameFrame}s, from
 * {@link IOverwolfOverlayApi.startGameFrameCapture}.
 *
 * @since 2.9.2
 */
interface GameFrameCapture {
  /** Whether the stream has ended. */
  readonly stopped: boolean;

  /** Ends the stream; `stopped` then fires with `stopped`. Idempotent. */
  stop(): void;

  getStats(): GameFrameCaptureStats;

  /** Fires for each frame. Release every frame. */
  on(eventName: "frame", listener: (frame: GameFrame) => void): this;

  /** Fires once, when the stream ends. */
  on(
    eventName: "stopped",
    listener: (reason: GameFrameCaptureStopReason) => void,
  ): this;

  once(eventName: "frame", listener: (frame: GameFrame) => void): this;

  once(
    eventName: "stopped",
    listener: (reason: GameFrameCaptureStopReason) => void,
  ): this;

  off(eventName: "frame", listener: (frame: GameFrame) => void): this;

  off(
    eventName: "stopped",
    listener: (reason: GameFrameCaptureStopReason) => void,
  ): this;
}



/**
 * APIs for managing Overwolf overlay windows, hotkeys, input modes, and game integration.
 *
 * Enables apps to:
 * - Register and track game activity.
 * - Inject overlays into supported games.
 * - Manage hotkeys.
 * - Control input interception behavior.
 *
 * Extends the `EventEmitter` interface to allow for subscription to overlay-related events such as
 * game launch, focus changes, and input mode transitions.
 *
 * @example
 * ```ts
 * private _overlayApi: IOverwolfOverlayApi;
 *
 * this._overlayApi.on('game-launched', (event, gameInfo) => {
 *   if (gameInfo.supported === true) {
 *     event.inject();
 *   }
 * });
 * ```
 */
interface IOverwolfOverlayApi extends EventEmitter {
  /**
   *  Create new Overlay window.
   * @param options - Window configuration including name, z-order, passthrough, etc.
   * @returns A promise that resolves to the created `OverlayBrowserWindow`.
   * @see {@link OverlayWindowOptions}.
   * @see {@link OverlayBrowserWindow}.
   */
  createWindow(options: OverlayWindowOptions): Promise<OverlayBrowserWindow>;

  /**
   * Register games to track for overlay injection.
   * @param filter - Configuration specifying which games to register and whether to include unsupported titles.
   * @see {@link GamesFilter}.
   */
  registerGames(filter: GamesFilter);

  /**
   * Retrieves information about the currently active game, if available.
   * @see {@link ActiveGameInfo}.
   */
  getActiveGameInfo(): ActiveGameInfo | undefined;

  /**
   * Get all open overlay windows.
   * @returns An array of `OverlayBrowserWindow` instances.
   * @see {@link OverlayBrowserWindow}.
   */
  getAllWindows(): OverlayBrowserWindow[];

  /**
   * Returns the overlay window associated with a given `WebContents` instance.
   * @param webContents - The Electron WebContents to query.
   * @see {@link OverlayBrowserWindow}.
   * @returns The corresponding overlay window or `null` if not found.
   */
  fromWebContents(webContents: WebContents): OverlayBrowserWindow | null;

  /**
   * Returns the overlay window associated with a given `BrowserWindow`.
   *
   * @param browserWindow - The Electron `BrowserWindow` to query.
   * @returns The corresponding overlay window or `null` if not owned by the overlay system.
   * @see {@link OverlayBrowserWindow}.
   */
  fromBrowserWindow(browserWindow: BrowserWindow): OverlayBrowserWindow | null;

  /**
   * Requests game injection for the specified class ID (late injection).
   *
   * If the game is running, the 'game-launched' event will be emitted, and you can call `event.inject()` to inject the overlay.
   * If another game is already injected, the overlay will move to the newly injected game.
   *
   * Throws an error if the game is not running.
   *
   * @param classId - The class ID of the game to inject the overlay into.
   */
  requestGameInjection(classId: number): Promise<void>;

  /**
   * The hotkeys API used to register, update, and remove overlay hotkeys.
   * @see {@link IOverlayHotkeys}.
   */
  hotkeys: IOverlayHotkeys;

  /**
   * The current version of the overlay package.
   *
   * @since 1.7.0
   */
  readonly version: string;

  /**
   * Enters Overlay "Exclusive Mode" to intercept user input in games where the mouse cursor is not visible.
   *
   * The `game-input-exclusive-mode-changed` event fires if exclusive mode was entered.
   *
   * NOTE: This is only supported when `getActiveGameInfo().gameInputInfo.canInterceptInput` is `false`.
   * Calling this function when unsupported will
   * be ignored and will not throw an exception.
   */
  enterExclusiveMode(options?: ExclusiveInputOptions): void;

  /**
   * Exits Overlay "Exclusive Mode", allowing user input to be sent to the game.
   *
   * This is only effective if `getActiveGameInfo().gameInputInfo.canInterceptInput` is `true`.
   *
   */
  exitExclusiveMode(): void;

  /**
   * Install ow-electron helpers to
   * `%CommonProgramFiles%\<app-name>\` with UAC elevation.
   * Allows injection into high elevation games.
   * No-ops if files are already present.
   *
   * @throws `HelperInstallError`
   *  - `exitCode 1223` — user cancelled the UAC prompt (ERROR_CANCELLED)
   *  - `err.exitCode !== 1223` — the installer process failed. Log `err.exitCode` and investigate.
   *  - any other non-zero exitCode — installation failed.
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
   * } catch (err: any) {
   *   if (err.exitCode === 1223) {
   *     // User cancelled the UAC prompt — not an error, just inform the user
   *     console.warn('User cancelled UAC prompt');
   *   } else {
   *     console.error('Installation failed, exitCode:', err.exitCode);
   *   }
   * }
   * ```
   *
   * @example Typical integration flow
   * ```ts
   * async function ensureElevatedInjection(api: IOverwolfOverlayApi) {
   *   const installed = await api.isHighElevationHelperInstalled();
   *   if (!installed) {
   *     await api.installHighElevationHelper(); // may throw — handle UAC cancel
   *   }
   *   // Injection into elevated games now happens automatically on game launch
   * }
   * ```
   * @returns Resolves when installation completes.
   *
   *
   *
   */
  installHighElevationHelper?(): Promise<void>;

  /**
   * Returns true if ow-electron helpers is already installed in
   * `%CommonProgramFiles%\<app-name>\`.
   *
   * @returns `true` if the helper is installed and ready.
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
   * Captures the current game frame and saves it to disk.
   *
   * In a game with a capture producer (D3D11, D3D12, OpenGL and Vulkan; see
   * {@link IOverwolfOverlayApi.getGameCaptureStatus}) the game only hands
   * over one frame: the overlay host encodes and writes the file, and calls
   * made while another is pending are all served (since 2.9.2). Otherwise
   * (D3D9, or capture turned off) the game captures and writes the image
   * itself, and only one screenshot can be in progress at a time: a call
   * made while a previous one is pending rejects immediately.
   *
   * For an image in memory rather than a file, use
   * {@link IOverwolfOverlayApi.captureGameScreenshot}.
   *
   * The output format is resolved by precedence: an explicit `format`
   * argument wins; otherwise the extension already present in `filePath`
   * (`.jpg`/`.jpeg` or `.bmp`) is used; otherwise it defaults to `'bmp'`.
   * The file extension is then normalized to match the resolved format, so
   * an existing extension is rewritten rather than doubled (e.g.
   * `shot.jpg` stays `shot.jpg`, and `shot.png` with `format: 'jpg'` becomes
   * `shot.jpg`).
   *
   * Internally all backends (D3D9, D3D11, D3D12, Vulkan) capture as BMP
   * first and transcode to JPEG on demand, ensuring correct colors across
   * all graphics APIs and formats.
   *
   * @param filePath - Absolute path (UTF-8) where the image will be saved.
   * @param format - Output image format: `'jpg'` or `'bmp'`. When omitted,
   *   the extension in `filePath` is used, falling back to `'bmp'`.
   * @returns A promise that resolves with the absolute path the file was
   *   actually written to, including the normalized extension (which may
   *   differ from `filePath`).
   *
   * @throws `'no active game'` — the overlay is not currently injected into
   *   any game. Wait for the `game-injected` event before calling.
   * @throws `'screenshot already in progress'` — a previous capture has not
   *   yet completed, in a game without a capture producer. Await the
   *   previous promise before calling again.
   * @throws `'no active graphics device'` — the game has no active GPU
   *   device at this moment (e.g. the game window is minimized or in a
   *   device-lost state). Try again once the game is in the foreground.
   * @throws `'capture failed: <backend>'` — the GPU-side readback failed
   *   (e.g. staging texture creation, memory map, or WIC encode error).
   *   With a capture producer, `<backend>` is the capture error's message,
   *   e.g. when the game presents no frame for 5 seconds.
   *
   * @example
   * ```ts
   * overlay.on('game-injected', () => {
   *   overlay.hotkeys.register(
   *     { name: 'screenshot', keyCode: 'F9', passthrough: false },
   *     async (hotkey, state) => {
   *       if (state !== 'pressed') return;
   *       const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
   *       const filePath = path.join(app.getPath('pictures'), `screenshot_${ts}`);
   *       try {
   *         const savedPath = await overlay.takeScreenshot(filePath, 'jpg');
   *         console.log('screenshot written to', savedPath); // ...filePath.jpg
   *       } catch (err) {
   *         console.error('Screenshot failed:', err.message);
   *       }
   *     }
   *   );
   * });
   * ```
   */
  takeScreenshot(filePath: string, format?: 'jpg' | 'bmp'): Promise<string>;

  /**
   * Records a Windows per-executable GPU preference for this application, so
   * Chromium's GPU process runs on the same adapter as games do.
   *
   * The shared-texture path requires that: a shared GPU texture handle can only be opened on
   * the adapter that created it, and Chromium takes the adapter driving the **primary
   * display** while games run on the discrete GPU. When those differ the overlay falls back
   * to the CPU copy path and emits `shared-texture-unavailable`.
   *
   * **An application restart is normally required.** DXGI reads this preference when a
   * process creates its D3D device, which Chromium's GPU process has already done by the time
   * this API is reachable. Call {@link IOverwolfOverlayApi.getGpuPreference} to learn whether
   * the application is *already* aligned and therefore needs no restart; this method is
   * idempotent, so calling it unconditionally is safe.
   *
   * **Alternative with no restart.** Appending Chromium's `force_high_performance_gpu` switch
   * from the application's main script, **before** the `ready` event, starts the GPU process
   * on the high-performance adapter from the first launch. It affects only Chromium's GPU
   * process and writes no Windows setting, though it still keeps the discrete GPU awake while
   * the application runs. The overlay package loads after `ready`, so it cannot apply the
   * switch itself.
   *
   * **Side effects &mdash; read before calling.** It moves the **entire application's**
   * rendering to that GPU, draining laptop battery and keeping the discrete GPU awake; it is
   * persistent, user-visible Windows state under
   * Settings &rarr; System &rarr; Display &rarr; Graphics; and it is keyed on the executable
   * path, so moving or renaming the application leaves a stale entry behind. It is therefore
   * **never applied implicitly**. Pass `'default'` to remove the entry, the recommended
   * revert on uninstall or when the user turns the overlay off.
   *
   * @param preference - `'highPerformance'` to pin this application to the high-performance
   *   adapter, or `'default'` to remove the entry and let Windows decide.
   * @returns A promise that resolves once the preference has been recorded.
   * @throws If the registry cannot be written, or on a non-Windows platform.
   * @see {@link GpuPreference}.
   * @see {@link https://dev.overwolf.com/ow-electron/reference/examples/overlay | Overlay examples}
   * @see {@link https://www.electronjs.org/docs/latest/api/command-line-switches#--force_high_performance_gpu | --force_high_performance_gpu}
   *
   * @example
   * ```ts
   * overlay.on('shared-texture-unavailable', async (reason) => {
   *   if (reason !== 'gpuAdapterMismatch') return;
   *   if ((await overlay.getGpuPreference()) === 'highPerformance') return;
   *   await overlay.setGpuPreference('highPerformance');
   *   promptUserToRestart(); // takes effect on the next launch
   * });
   * ```
   *
   * @example
   * ```ts
   * // Main script, before `app` is ready - no restart needed.
   * app.commandLine.appendSwitch('force_high_performance_gpu');
   * ```
   *
   * @since 2.0.5
   */
  setGpuPreference(preference: GpuPreference): Promise<void>;

  /**
   * Returns the GPU preference currently recorded for this application's executable.
   *
   * Resolves to `'default'` when no entry exists &mdash; "no entry" and "let Windows decide"
   * are the same state, so this never resolves `undefined`.
   *
   * @returns A promise resolving to the recorded preference.
   * @throws On a non-Windows platform.
   * @see {@link IOverwolfOverlayApi.setGpuPreference}.
   * @see {@link GpuPreference}.
   *
   * @since 2.0.5
   */
  getGpuPreference(): Promise<GpuPreference>;

  /**
   * Enables the overlay's best support for Vulkan games. Without it the
   * overlay makes a Vulkan game rebuild its swap chain when it attaches (a
   * short hitch), or cannot draw at all in a game that does not rebuild it.
   *
   * The registration stays in place across restarts and app updates, so your
   * app needs to make it only once: check `getVulkanLayerStatus()` when your
   * app starts and call this only when `registered` is `false`. The utility
   * keeps the registered layer up to date on every start. The call shows no
   * prompt, and calling it again is harmless.
   *
   * @throws {@link UtilityApiError} setup failed - log `err.message`
   * @throws `Error` the utility package is not loaded, or is older than 2.12.1
   *
   * @remarks
   * Forwards to the utility package's `registerVulkanLayer()`: it is the same
   * registration, and it covers recording too.
   *
   * Games that run as administrator are covered only after the call has been
   * made once while your app runs as administrator. When your app runs as
   * administrator and {@link VulkanLayerStatus.coversElevatedGames} is
   * `false`, call it again.
   *
   * @example
   * ```ts
   * // runningAsAdmin: whether your app runs as administrator right now
   * const status = await api.getVulkanLayerStatus();
   * if (!status.registered || (runningAsAdmin && !status.coversElevatedGames)) {
   *   try {
   *     await api.registerVulkanLayer();
   *   } catch (err) {
   *     console.error('Vulkan layer setup failed:', (err as UtilityApiError).message);
   *   }
   * }
   * ```
   */
  registerVulkanLayer?(): Promise<VulkanLayerStatus>;

  /**
   * Undoes `registerVulkanLayer()` for your app. Other ow-electron apps are
   * not affected.
   *
   * @throws {@link UtilityApiError} not running as administrator - nothing was changed; call again as administrator
   * @throws `Error` the utility package is not loaded, or is older than 2.12.1
   *
   * @remarks
   * Forwards to the utility package's `unregisterVulkanLayer()`.
   *
   * If your app registered it while running as administrator, this call needs
   * administrator rights too. Without them it fails and changes nothing; call
   * it again as administrator.
   *
   * @returns Resolves when done.
   */
  unregisterVulkanLayer?(): Promise<void>;

  /**
   * Whether `registerVulkanLayer()` is in effect for your app. Forwards to
   * the utility package's `getVulkanLayerStatus()`.
   *
   * @returns The layer's status for your app. Never rejects: when the utility
   * package is not loaded, or is older than 2.12.1, both fields are `false`.
   */
  getVulkanLayerStatus?(): Promise<VulkanLayerStatus>;

  /**
   * Returns the capture state of the active game: whether it can be captured
   * and, if not, why; its graphics API and frame size; and whether
   * {@link GameFrame}s (GPU textures) can be delivered.
   *
   * Served from state the overlay already holds; it never waits on the game.
   * Listen to `game-capture-status-changed` to follow it.
   *
   * @returns The current {@link GameCaptureStatus}.
   *
   * @example
   * ```ts
   * const status = overlay.getGameCaptureStatus();
   * if (!status.available) {
   *   console.log('cannot capture:', status.reason); // e.g. 'noActiveGame'
   * } else if (!status.gpuFramesAvailable) {
   *   // Screenshots and bitmaps work; GPU frames do not.
   *   console.log('no GPU frames:', status.gpuFramesUnavailableReason);
   * }
   * ```
   *
   * @since 2.9.2
   */
  getGameCaptureStatus(): GameCaptureStatus;

  /**
   * Captures the game as an Electron `NativeImage`: the game's own pixels,
   * without the overlay, with opaque alpha.
   *
   * The game hands over one frame and goes on rendering; cropping, scaling
   * and the readback run in the overlay host. Calls made together are served
   * from the same frame.
   *
   * @param options - `rect` selects a region in the game's frame pixels
   *   (clamped to the frame), `size` scales the result, `timeoutMs` (default
   *   5000) bounds the wait and `signal` cancels it.
   * @returns A promise that resolves to the image.
   *
   * @throws A {@link GameCaptureError}; `code` is one of `noActiveGame`,
   *   `captureUnavailable` (see {@link GameCaptureStatus.reason}),
   *   `invalidOptions`, `timeout` (the game presented no frame, e.g. while
   *   minimized), `cancelled`, `gameExited`, `deviceLost`, `busy` or
   *   `internal`.
   *
   * @example
   * ```ts
   * const image = await overlay.captureGameScreenshot({
   *   rect: { x: 0, y: 0, width: 512, height: 256 },
   * });
   * await fs.promises.writeFile('corner.png', image.toPNG());
   * ```
   *
   * @since 2.9.2
   */
  captureGameScreenshot(options?: GameCaptureOptions): Promise<NativeImage>;

  /**
   * Captures the game's raw pixels into a `Buffer` the caller owns: `rgba`
   * (default), `bgra` or `gray8` (one luminance byte a pixel), rows packed
   * top to bottom with opaque alpha.
   *
   * Useful for OCR, image matching and encoding of your own. Several bitmaps
   * requested together come from the same game frame (equal `frameIndex`).
   *
   * @param options - As {@link IOverwolfOverlayApi.captureGameScreenshot},
   *   plus `format`.
   * @returns A promise that resolves to the {@link GameBitmap}.
   *
   * @throws A {@link GameCaptureError}, as for
   *   {@link IOverwolfOverlayApi.captureGameScreenshot}.
   *
   * @example
   * ```ts
   * // A gray region for OCR: 512 * 256 bytes, stride 512.
   * const bitmap = await overlay.captureGameBitmap({
   *   rect: { x: 100, y: 40, width: 512, height: 256 },
   *   format: 'gray8',
   *   timeoutMs: 1000,
   * });
   * runOcr(bitmap.data, bitmap.width, bitmap.height, bitmap.stride);
   *
   * // Cancel a pending capture.
   * const controller = new AbortController();
   * const pending = overlay.captureGameBitmap({ signal: controller.signal });
   * controller.abort(); // pending rejects with code 'cancelled'
   * ```
   *
   * @since 2.9.2
   */
  captureGameBitmap(options?: GameBitmapOptions): Promise<GameBitmap>;

  /**
   * Captures the game as a GPU texture ({@link GameFrame}), with no copy to
   * the CPU. Import it with Electron's `sharedTexture` module to draw it in a
   * renderer with WebGPU, WebGL or a `<video>`, or to encode it on the GPU.
   *
   * Needs ow-electron 42.7.1 or later, and Electron's GPU process on the same
   * GPU as the game (check {@link GameCaptureStatus.gpuFramesAvailable}).
   * Where that fails, use {@link IOverwolfOverlayApi.captureGameBitmap} or
   * {@link IOverwolfOverlayApi.captureGameScreenshot}, which always work.
   *
   * Release every frame (see {@link GameFrame} for the release contract).
   * `frame.importSharedTexture()` releases it once every process has
   * released the import.
   *
   * @param options - As {@link IOverwolfOverlayApi.captureGameScreenshot},
   *   plus `format`: `bgra` (default), `rgba`, or `gray8`, delivered as NV12
   *   with neutral chroma and an even size.
   * @returns A promise that resolves to the {@link GameFrame}.
   *
   * @throws A {@link GameCaptureError}, as for
   *   {@link IOverwolfOverlayApi.captureGameScreenshot}, plus
   *   `unsupportedElectron` and `gpuAdapterMismatch`.
   *
   * @example
   * ```ts
   * // main process
   * import { sharedTexture } from 'electron';
   *
   * const frame = await overlay.captureGameFrame({
   *   size: { width: 640, height: 360 },
   * });
   * const imported =
   *   frame.importSharedTexture<Electron.SharedTextureImported>();
   * await sharedTexture.sendSharedTexture({
   *   frame: win.webContents.mainFrame,
   *   importedSharedTexture: imported,
   * });
   * imported.release(); // the renderer holds its own reference
   *
   * // renderer (WebGPU)
   * sharedTexture.setSharedTextureReceiver(async ({ importedSharedTexture }) => {
   *   const videoFrame = importedSharedTexture.getVideoFrame();
   *   const texture = device.importExternalTexture({ source: videoFrame });
   *   // ... draw with texture, device.queue.submit(...) ...
   *   await device.queue.onSubmittedWorkDone(); // before release, always
   *   videoFrame.close();
   *   importedSharedTexture.release();
   * });
   * ```
   *
   * @since 2.9.2
   */
  captureGameFrame(options?: GameFrameOptions): Promise<GameFrame>;

  /**
   * Starts a stream of {@link GameFrame}s at up to `frameRate` frames per
   * second (default 30, at most 60). The game is asked for frames only while
   * a stream runs, at the rate of the fastest stream.
   *
   * The stream emits `frame` for each frame and `stopped` once, with the
   * reason, when it ends. It holds at most `maxPendingFrames` (default 3, at
   * most 8) unreleased frames and drops frames beyond that, so release each
   * frame when done with it. The stream follows the game across resolution
   * changes.
   *
   * @param options - As {@link IOverwolfOverlayApi.captureGameFrame}, plus
   *   `frameRate` and `maxPendingFrames`; no `timeoutMs` or `signal`.
   * @returns A promise that resolves to the running
   *   {@link GameFrameCapture}.
   *
   * @throws A {@link GameCaptureError} with code `noActiveGame`,
   *   `captureUnavailable`, `invalidOptions`, `unsupportedElectron` or
   *   `gpuAdapterMismatch`.
   *
   * @example
   * ```ts
   * const capture = await overlay.startGameFrameCapture({ frameRate: 30 });
   * capture.on('frame', async (frame) => {
   *   const imported =
   *     frame.importSharedTexture<Electron.SharedTextureImported>();
   *   try {
   *     await sharedTexture.sendSharedTexture({
   *       frame: win.webContents.mainFrame,
   *       importedSharedTexture: imported,
   *     });
   *   } finally {
   *     imported.release();
   *   }
   * });
   * capture.on('stopped', (reason) => console.log('stream ended:', reason));
   * // ...
   * capture.stop();
   * console.log(capture.getStats()); // { delivered, dropped, pending }
   * ```
   *
   * @since 2.9.2
   */
  startGameFrameCapture(
    options?: GameFrameCaptureOptions,
  ): Promise<GameFrameCapture>;

  /**
   * Fires when an internal error occurs within the overlay system.
   */
  on(eventName: 'error', listener: (...args: any[]) => void): this;

  /**
   * Fires when a registered game is launched.
   * Call `event.inject()` to enable the overlay for the game.
   *
   * @param eventName - The event identifier for when a game is launched.
   * @param listener - Callback with game launch event and game metadata.
   * @see {@link GameInfo}.
   */
  on(
    eventName: 'game-launched',
    listener: (event: GameLaunchEvent, gameInfo: GameInfo) => void,
  ): this;

  /**
   * Fires when a registered game process terminates.
   *
   * Useful for performing cleanup, UI updates, or closing overlay windows.
   *
   * @param eventName - The event identifier for when the game exits.
   * @param listener - A callback function that receives the game info of the exited game.
   *
   * @example
   * ```ts
   * overlay.on('game-exit', (gameInfo, wasInjected) => {
   *   console.log(`Game exited: ${gameInfo.title} and ${wasInjected ? 'was injected' : 'was not injected'}`);
   *   closeOverlayWindows();
   * });
   * ```
   *
   * @see {@link GameInfo}.
   */
  on(
    eventName: 'game-exit',
    listener: (gameInfo: GameInfo, wasInjected: boolean) => void,
  ): this;

  /**
   * Fires when the overlay is ready and successfully injected into the game.
   *
   * @param eventName - `game-injected`
   * @param listener - Callback with game info.
   * @see {@link GameInfo}.
   */
  on(eventName: 'game-injected', listener: (gameInfo: GameInfo) => void): this;

  /**
   * Fires when overlay injection into the game fails.
   *
   * @param eventName - `game-injection-error`
   * @param listener - Callback with game info, error message, and optional additional args.
   * @see {@link GameInfo}.
   */
  on(
    eventName: 'game-injection-error',
    listener: (gameInfo: GameInfo, error: string, ...args: any[]) => void,
  ): this;

  /**
   * Fires when the game window focus state changes.
   *
   * Also fires for a game whose injection was dismissed
   * ({@link GameLaunchEvent.dismiss}). That window info carries position, size and focus
   * only, with no graphics or shared-texture fields, so it is not a substitute for the first
   * `game-window-changed`.
   *
   * @param eventName - `game-focus-changed`
   * @param listener - Callback with window info, game info, and focus state.
   * @see {@link GameWindowInfo}.
   * @see {@link GameInfo}.
   */
  on(
    eventName: 'game-focus-changed',
    listener: (
      window: GameWindowInfo,
      gameInfo: GameInfo,
      focus: boolean,
    ) => void,
  ): this;

  /**
   * Fires when the game window is resized or changes position, and once when the injected
   * client first reports the window. That first event is the earliest point where
   * {@link GameWindowInfo} is available.
   *
   * @param eventName - `game-window-changed`
   * @param listener - Callback with window info, game info, and optional reason.
   * @see {@link GameWindowInfo}.
   * @see {@link GameInfo}.
   * @see {@link GameWindowUpdateReason}.
   */
  on(
    eventName: 'game-window-changed',
    listener: (
      window: GameWindowInfo,
      gameInfo: GameInfo,
      reason?: GameWindowUpdateReason,
    ) => void,
  ): this;

  /**
   * Fires when the injected game's window is destroyed, which on many games
   * happens seconds before the process exits. `game-exit` still follows and
   * remains the authoritative end-of-session event.
   *
   * Not emitted for OOPO games.
   *
   * @param eventName - `game-window-destroyed`
   * @param listener - Callback with the game info of the destroyed window.
   * @see {@link GameInfo}.
   */
  on(
    eventName: 'game-window-destroyed',
    listener: (gameInfo: GameInfo) => void,
  ): this;

  /**
   * Fires when the game input interception capability changes.
   *
   * @param eventName - `game-input-interception-changed`
   * @param listener - Callback with updated input state.
   * @see {@link GameInputInterception}.
   *
   */
  on(
    eventName: 'game-input-interception-changed',
    listener: (info: GameInputInterception) => void,
  ): this;

  /**
   * Fires when exclusive input mode state changes.
   *
   * @param eventName - `game-input-exclusive-mode-changed`
   * @param listener - Callback with input mode details.
   * @see {@link GameInputInterception}.
   */
  on(
    eventName: 'game-input-exclusive-mode-changed',
    listener: (info: GameInputInterception) => void,
  ): this;

  /**
   * Fires when the shared-texture rendering path cannot be used with the current game, with
   * the reason:
   *
   * - `unsupportedGraphicsApi`&mdash;the game's graphics API cannot composite GPU textures
   *   (D3D9 / Vulkan, or OpenGL on a GPU driver without `WGL_NV_DX_interop2`). Nothing to
   *   fix.
   * - `gpuAdapterMismatch`&mdash;the game renders on a **different GPU adapter than
   *   Chromium**; a shared texture handle can only be opened on the adapter that created it.
   *   Fixable with {@link IOverwolfOverlayApi.setGpuPreference} and a restart, or from the
   *   first launch with Chromium's `force_high_performance_gpu` switch; both adapters are
   *   named in the overlay log.
   * - `copyFailure`&mdash;the game **repeatedly failed to open the shared texture handles it
   *   received in-game**. The overlay retried, then abandoned the path for this game.
   *   {@link IOverwolfOverlayApi.setGpuPreference} may help when the root cause is
   *   adapter-related; details are in the overlay log.
   * - `handleTransportBlocked`&mdash;the GPU textures **could not be handed to the game
   *   process at all**. Nothing the application can do.
   *
   * Fires at most **once per injected game**. The first two reasons are detected when the
   * game's graphics are detected, before any frame is sent; `copyFailure` and
   * `handleTransportBlocked` are reached only after frames were sent and repeatedly failed to
   * arrive or draw. Either way, the affected overlay windows have already been switched to the
   * CPU copy path by the time the event fires, so they stay visible and interactive, and
   * {@link GameWindowInfo.isSharedTextureAvailable} reports `false` for the game.
   *
   * @param eventName - `shared-texture-unavailable`
   * @param listener - Callback invoked once for the current game with the reason.
   *
   * @see {@link https://dev.overwolf.com/ow-electron/reference/examples/overlay | Overlay examples}
   *
   * @example
   * ```ts
   * overlay.on('shared-texture-unavailable', async (reason) => {
   *   if (reason !== 'gpuAdapterMismatch') return;
   *   if ((await overlay.getGpuPreference()) === 'highPerformance') return;
   *   await overlay.setGpuPreference('highPerformance');
   *   promptUserToRestart();
   * });
   * ```
   *
   * @since 2.0.5
   */
  on(
    eventName: 'shared-texture-unavailable',
    listener: (reason: SharedTextureUnavailableReason) => void,
  ): this;

  /**
   * Fires when any field of {@link IOverwolfOverlayApi.getGameCaptureStatus}
   * changes: a game is injected or exits, its capture producer starts or
   * fails, its frame size changes, or GPU frames become available or not.
   *
   * @param eventName - `game-capture-status-changed`
   * @param listener - Callback with the new status.
   *
   * @example
   * ```ts
   * overlay.on('game-capture-status-changed', (status) => {
   *   captureButton.disabled = !status.available;
   * });
   * ```
   *
   * @since 2.9.2
   */
  on(
    eventName: 'game-capture-status-changed',
    listener: (status: GameCaptureStatus) => void,
  ): this;
}
