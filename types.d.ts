import '@overwolf/ow-electron';
import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  Size,
  WebContents,
  Display,
  NativeImage,
  Rectangle
} from 'electron';

import { EventEmitter } from 'events';

// -----------------------------------------------------------------------------

// --- modules\utility.d.ts ---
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


// --- modules\recorder.d.ts ---
/**
 * 
 * The Overwolf Electron recording APIs integrate recording into the Overwolf Electron framework allowing you to record both audio and video.
 * 
 * The recoding API supports many different encoders and provides two recording modes so that you can create dynamic recording apps.
 * 
 * ## Recording modes
 * The recording feature supports two types of recording modes:
 * 
 * - Standard—all video is recorded from start to finish when stopped and is saved to storage.
 * - Replay—records based on a provided time frame (cached sliding buffer). Specify total buffer time and how much time to record before and/or after the recording starts. Once recording is complete the video will be saved to your storage.
 * 
 * ## Recorder package features
 * 
 * ### Capture Audio / Video
 * - Capture video from a specific display device or capture from a running game.
 * - Capture any audio input or output device, such as speakers, a microphone, or the game sound alone.
 * - Split capture into separate video files on-demand or using a timer.
 * - Multiple audio and video encoders supported.
 * - Multiple output formats supported.
 * - Control bitrate and encoding rate.
 * - Options to allocate specific audio tracks to specific audio devices.
 * 
 * ### Replays Capture
 * 
 * - Record a buffer of X seconds to memory without saving to disk.
 * - Allow for on-demand video capture to disk with a portion or all of the in-memory buffer.
 * - For example, when a highlight is detected while the replay is running, capture can be turned on to run for a timer, using X seconds already captured by the replay.
 * 
 * ### Game Listener
 * 
 * - Using the recording package, we can register for general events from supported games, such as game launch or exit.
 * - This can be used to trigger seamless recording as the game is loaded or alternately to start a replay and later trigger capture during appropriate moments.
 * 
 * ### Usage stats
 * 
 * While the recorder is actively recording, usage stats are provided such as:
 * 
 * - CPU & memory usage.
 * - Available disk space.
 * - Active FPS.
 * - Dropped frames information.
 * 
 * ## Example
 * 
 * Use the recording APIs with game events supplied by the [Game Events Provider](../../../live-game-data-gep/live-game-data-gep-intro.mdx) to create apps that can record video game play based on game events. This [sample app](https://github.com/overwolf/ow-electron-packages-sample) has a recording feature.
 * 
 * @packageDocumentation
 */

/**
 * Defines a rectangle by specifying its top-left coordinates and dimensions.
 *
 * Typically used for representing positions and sizes of elements or windows.
 *
 * @property top - The vertical coordinate of the top edge of the rectangle.
 * @property left - The horizontal coordinate of the left edge of the rectangle.
 * @property width - The width of the rectangle.
 * @property height - The height of the rectangle.
 *
 * @example
 * const rect: Rect = { top: 100, left: 50, width: 300, height: 200 };
 */
type Rect = { top: number; left: number; width: number; height: number };



/**
 * Defines the type of an audio device.
 * 
 * Defined as either and **input** device (e.g., microphone)
 * or an **output** device (e.g., speakers or headphones).
 *
 * @example
 * function setDevice(type: AudioDeviceType) {
 *   if (type === 'input') {
 *     console.log('Microphone selected');
 *   } else {
 *     console.log('Speaker selected');
 *   }
 * }
 */
type AudioDeviceType = 'input' | 'output';



/**
 * All available supported encoder types for video recording or streaming.
 *
 * These encoder identifiers are used to configure the encoding backend for tools like OBS.
 * Note that older `jim_*` encoder types were deprecated as of OBS version 0.31.0
 * and have been replaced by the `obs_nvenc_*` family of encoders.
 *
 * | Value                  | Description                                                                        |
 * | ---------------------- | ---------------------------------------------------------------------------------- |
 * | `'ffmpeg_svt_av1'`     | Software AV1 encoder using Intel's SVT-AV1 via FFmpeg.                             |
 * | `'ffmpeg_aom_av1'`     | Software AV1 encoder using AOMedia's libaom via FFmpeg.                            |
 * | `'obs_x264'`           | Software H.264 encoder using the x264 library (CPU-based).                         |
 * | `'h264_texture_amf'`   | Hardware-accelerated H.264 encoder using AMD's AMF with texture input.             |
 * | `'h265_texture_amf'`   | Hardware-accelerated H.265 (HEVC) encoder using AMD's AMF with texture input.      |
 * | `'av1_texture_amf'`    | Hardware-accelerated AV1 encoder using AMD's AMF with texture input.               |
 * | `'obs_qsv11_v2'`       | Hardware-accelerated H.264 encoder using Intel's QSV 1.1 API.                      |
 * | `'obs_qsv11_hevc'`     | Hardware-accelerated H.265 (HEVC) encoder using Intel's QSV 1.1 API.               |
 * | `'obs_qsv11_av1'`      | Hardware-accelerated AV1 encoder using Intel's QSV 1.1 API.                        |
 * | `'obs_nvenc_h264_tex'` | Hardware-accelerated H.264 encoder using NVIDIA's NVENC with texture input.        |
 * | `'obs_nvenc_hevc_tex'` | Hardware-accelerated H.265 (HEVC) encoder using NVIDIA's NVENC with texture input. |
 * | `'obs_nvenc_av1_tex'`  | Hardware-accelerated AV1 encoder using NVIDIA's NVENC with texture input.          |
 *
 * @remarks
 * This type includes software-based encoders (like `obs_x264`) and
 * hardware-accelerated encoders for various platforms (e.g., NVENC, QSV, AMF).
 *
 * @example
 * const encoder: kSupportedEncodersTypes = 'obs_nvenc_h264_tex';
 */
type kSupportedEncodersTypes =
/**
   * Software AV1 encoder using Intel's SVT-AV1 via FFmpeg.
   */
  | 'ffmpeg_svt_av1'
  /**
   * Software AV1 encoder using AOMedia's libaom via FFmpeg.
   */
  | 'ffmpeg_aom_av1'
  /**
   * Software H.264 encoder using the x264 library (CPU-based).
   */
  | 'obs_x264'
  /**
   * Hardware-accelerated H.264 encoder using AMD's AMF with texture input.
   */
  | 'h264_texture_amf'
  /**
   * Hardware-accelerated H.265 (HEVC) encoder using AMD's AMF with texture input.
   */
  | 'h265_texture_amf'
  /**
   * Hardware-accelerated AV1 encoder using AMD's AMF with texture input.
   */
  | 'av1_texture_amf'
  /**
   * Hardware-accelerated H.264 encoder using Intel's QSV 1.1 API.
   */
  | 'obs_qsv11_v2'
  /**
   * Hardware-accelerated H.265 (HEVC) encoder using Intel's QSV 1.1 API.
   */
  | 'obs_qsv11_hevc'
  /**
   * Hardware-accelerated AV1 encoder using Intel's QSV 1.1 API.
   */
  | 'obs_qsv11_av1'
  /**
   * Hardware-accelerated H.264 encoder using NVIDIA's NVENC with texture input.
   */
  | 'obs_nvenc_h264_tex'
  /**
   * Hardware-accelerated H.265 (HEVC) encoder using NVIDIA's NVENC with texture input.
   */
  | 'obs_nvenc_hevc_tex'
  /**
   * Hardware-accelerated AV1 encoder using NVIDIA's NVENC with texture input.
   */
  | 'obs_nvenc_av1_tex';


/**
 * List of audio encoder types available via FFmpeg.
 *
 * Typically used for exporting or streaming audio content in different formats.
 * Each variant maps to a specific FFmpeg audio codec.
 *
 * | Value                | Description                                                                                                                            |
 * | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
 * | `'ffmpeg_aac'`       | AAC (Advanced Audio Coding) encoder using FFmpeg. Widely supported across platforms; good balance of quality and compression.          |
 * | `'ffmpeg_opus'`      | Opus encoder using FFmpeg. High-efficiency codec commonly used for voice and streaming (e.g., Discord, WebRTC).                        |
 * | `'ffmpeg_pcm_s16le'` | PCM (Pulse-code Modulation) 16-bit signed little-endian. Uncompressed audio with moderate file size; excellent compatibility.          |
 * | `'ffmpeg_pcm_s24le'` | PCM 24-bit signed little-endian. Higher-resolution uncompressed audio format, often used in professional audio applications.           |
 * | `'ffmpeg_pcm_f32le'` | PCM 32-bit floating-point little-endian. Offers high dynamic range; used for precision in audio processing workflows.                  |
 * | `'ffmpeg_alac'`      | Apple Lossless Audio Codec (ALAC) encoder via FFmpeg. Provides lossless compression; typically used in the Apple ecosystem.            |
 * | `'ffmpeg_flac'`      | FLAC (Free Lossless Audio Codec) encoder via FFmpeg. Popular open-source lossless format with good compression and widespread support. |
 * | `string`             | Custom or unknown encoder type represented as a string.                                                                                |
 *
 * @remarks
 * If a custom encoder is used that is not in this predefined list, it can be specified as a `string`.
 *
 * @example
 * const audioEncoder: kKnownAudioEncodersTypes = 'ffmpeg_opus';
 */
type kKnownAudioEncodersTypes =
   /**
   * AAC (Advanced Audio Coding) encoder using FFmpeg.
   * Widely supported across platforms; good balance of quality and compression.
   */
  | 'ffmpeg_aac'

  /**
   * Opus encoder using FFmpeg.
   * High-efficiency codec commonly used for voice and streaming (e.g., Discord, WebRTC).
   */
  | 'ffmpeg_opus'

  /**
   * PCM (Pulse-code Modulation) 16-bit signed little-endian.
   * Uncompressed audio with moderate file size; excellent compatibility.
   */
  | 'ffmpeg_pcm_s16le'

  /**
   * PCM 24-bit signed little-endian.
   * Higher-resolution uncompressed audio format, often used in professional audio applications.
   */
  | 'ffmpeg_pcm_s24le'

  /**
   * PCM 32-bit floating-point little-endian.
   * Offers high dynamic range; used for precision in audio processing workflows.
   */
  | 'ffmpeg_pcm_f32le'

  /**
   * Apple Lossless Audio Codec (ALAC) encoder via FFmpeg.
   * Provides lossless compression; typically used in the Apple ecosystem.
   */
  | 'ffmpeg_alac'

  /**
   * FLAC (Free Lossless Audio Codec) encoder via FFmpeg.
   * Popular open-source lossless format with good compression and widespread support.
   */
  | 'ffmpeg_flac'

  /**
   * Custom or unknown encoder type represented as a string.
   */
  | string;

/**
 * PCI vendor IDs of the GPU vendors that provide a hardware video encoder.
 *
 * Values arrive as plain numbers, not hex strings - `0x10DE` is reported (and
 * logged) as `4318`. Comparing against either form works.
 *
 * | Value    | Decimal | Vendor | Encoders        |
 * | -------- | ------- | ------ | --------------- |
 * | `0x10DE` | `4318`  | NVIDIA | `obs_nvenc_*`   |
 * | `0x1002` | `4098`  | AMD    | `*_texture_amf` |
 * | `0x8086` | `32902` | Intel  | `obs_qsv11_*`   |
 *
 * @see {@link VideoEncoderInfo.vendorId}
 *
 * @example
 * const isNvidia = encoder.vendorId === 0x10DE;
 */
type kGpuVendorId =
  /**
   * NVIDIA (4318).
   */
  | 0x10DE
  /**
   * AMD (4098).
   */
  | 0x1002
  /**
   * Intel (32902).
   */
  | 0x8086;

/**
 * Fixed audio sample rate of 48kHz.
 *
 * Commonly used in professional audio and video recording, broadcasting,
 * and streaming. Offers a balance between quality and performance, and is
 * often the default sample rate in real-time communication systems.
 *
 * @example
 * const sampleRate: kSampleRate48kHz = 48000;
 */
type kSampleRate48kHz = 48000;

/**
 * Fixed audio sample rate of 44.1 kHz.
 *
 * This is the standard sample rate used for audio CDs and is commonly used
 * in music production and general-purpose audio playback.
 *
 * @example
 * const sampleRate: kSampleRate441kHz = 44100;
 */
type kSampleRate441kHz = 44100;



/**
 * Supported speaker layout configurations.
 *
 * These layout identifiers correspond to common channel arrangements used in audio output systems.
 * They are typically used to configure spatial audio or multichannel playback environments.
 *
 * | Value                | Description                                                                                     |
 * | -------------------- | ----------------------------------------------------------------------------------------------- |
 * | `'SPEAKERS_MONO'`    | Mono output — single audio channel.                                                             |
 * | `'SPEAKERS_STEREO'`  | Stereo output — standard left and right channels.                                               |
 * | `'SPEAKERS_2POINT1'` | 2.1 output — stereo plus one subwoofer (LFE) channel.                                           |
 * | `'SPEAKERS_4POINT0'` | 4.0 output — quadraphonic layout with front and rear left/right channels.                       |
 * | `'SPEAKERS_4POINT1'` | 4.1 output — quadraphonic layout plus one subwoofer channel.                                    |
 * | `'SPEAKERS_5POINT1'` | 5.1 surround — front left/right, center, rear left/right, and subwoofer (LFE).                  |
 * | `'SPEAKERS_7POINT1'` | 7.1 surround — front left/right, center, rear left/right, side left/right, and subwoofer (LFE). |
 *
 * @example
 * const layout: kSpeakerLayout = 'SPEAKERS_5POINT1';
 */
type kSpeakerLayout =
   /**
   * Mono output — single audio channel.
   */
  | 'SPEAKERS_MONO'
  /**
   * Stereo output — standard left and right channels.
   */
  | 'SPEAKERS_STEREO'
  /**
   * 2.1 output — stereo plus one subwoofer (LFE) channel.
   */
  | 'SPEAKERS_2POINT1'
  /**
   * 4.0 output — quadraphonic layout with front and rear left/right channels.
   */
  | 'SPEAKERS_4POINT0'
  /**
   * 4.1 output — quadraphonic layout plus one subwoofer channel.
   */
  | 'SPEAKERS_4POINT1'
  /**
   * 5.1 surround — front left/right, center, rear left/right, and subwoofer (LFE).
   */
  | 'SPEAKERS_5POINT1'
  /**
   * 7.1 surround — front left/right, center, rear left/right, side left/right, and subwoofer (LFE).
   */
  | 'SPEAKERS_7POINT1';


/**
 * A utility class for defining named color constants.
 *
 * This example class provides predefined color values
 * that can be reused across the application.
 *
 * @example
 * const color = Colors.Red;
 */
  declare class Colors {
  /**
   * Represents the color red.
   */  
  public static readonly Red = 'Red';
}

/**
 * Audio track selection flags.
 *
 * Each value corresponds to a specific audio track using a bitmask format.
 * You can combine tracks using bitwise OR operations. For example, `Track1 | Track2` is `3`.
 *
 * | Value    | Description                                 |
 * | -------- | ------------------------------------------- |
 * | `0`      | No audio track selected.                    |
 * | `1`      | Select audio Track 1.                       |
 * | `2`      | Select audio Track 2.                       |
 * | `4`      | Select audio Track 3.                       |
 * | `8`      | Select audio Track 4.                       |
 * | `16`     | Select audio Track 5.                       |
 * | `32`     | Select audio Track 6.                       |
 * | `0xff`   | Select all available tracks (bitmask 0xff). |
 * | `number` | Any custom or combined track.               |
 *
 * @remarks
 * - This format is useful when routing or encoding specific audio channels.
 * - The `number` type is included to allow for custom or combined values not explicitly listed.
 *
 * @example
 * const tracks: AudioTracks = 1 | 2; // Track1 and Track2
 */
type AudioTracks =
/**
   * No audio track selected.
   */
  | 0
  /**
   * Select audio Track 1.
   */
  | 1
  /**
   * Select audio Track 2.
   */
  | 2
  /**
   * Select audio Track 3.
   */
  | 4
  /**
   * Select audio Track 4.
   */
  | 8
  /**
   * Select audio Track 5.
   */
  | 16
  /**
   * Select audio Track 6.
   */
  | 32
  /**
   * Select all available tracks (bitmask 0xff).
   */
  | 0xff
  /**
   * Any custom or combined track.
   */
  | number;



/**
 * Available methods for capturing the display in screen recording or streaming.
 *
 * These values determine the underlying capture technology used for grabbing screen content.
 * Selection may depend on hardware support, performance, or compatibility.
 *
 * | Value      | Description                                                                                             |
 * | ---------- | ------------------------------------------------------------------------------------------------------- |
 * | `'Auto'`   | Automatically select the best capture method based on the system's capabilities.                        |
 * | `'DXGI'`   | Use DXGI (DirectX Graphics Infrastructure) for capturing. Offers high performance on supported systems. |
 * | `'BitBlt'` | Use BitBlt (Bit Block Transfer), a legacy GDI-based capture method. May be less performant.             |
 * | `'WGC'`    | Use Windows Graphics Capture (WGC), available on Windows 10+ with improved performance and stability.   |
 *
 * @example
 * const captureType: DisplayCaptureType = "DXGI";
 */
type DisplayCaptureType = 
  /**
   * Automatically select the best capture method based on the system's capabilities.
   */
  | "Auto"
  /**
   * Use DXGI (DirectX Graphics Infrastructure) for capturing. Offers high performance on supported systems.
   */
  | "DXGI"
  /**
   * Use BitBlt (Bit Block Transfer), a legacy GDI-based capture method. May be less performant.
   */
  | "BitBlt"
  /**
   * Use Windows Graphics Capture (WGC), available on Windows 10+ with improved performance and stability.
   */
  | "WGC";

/**
 * Type of window capture method.
 *
 * | Value      | Description                                                                                           |
 * | ---------- | ----------------------------------------------------------------------------------------------------- |
 * | `'Auto'`   | Automatically select the best window capture method.                                                  |
 * | `'BitBlt'` | Use BitBlt (Bit Block Transfer), a legacy GDI-based capture method. May be less performant.           |
 * | `'WGC'`    | Use Windows Graphics Capture (WGC), available on Windows 10+ with improved performance and stability. |
 */
type WindowCaptureType =
  /**
   * Automatically select the best window capture method.
   */
  "Auto"
  /**
   * Use BitBlt (Bit Block Transfer), a legacy GDI-based capture method. May be less performant.
   */
  | "BitBlt"
  /**
   * Use Windows Graphics Capture (WGC), available on Windows 10+ with improved performance and stability.
   */
  | "WGC";

/**
 * Type of source to capture during screen recording or streaming.
 *
 * These source types determine what part of the system the capture engine will target.
 *
 * | Value       | Description                                                                   |
 * | ----------- | ----------------------------------------------------------------------------- |
 * | `'Display'` | Capture the entire display (monitor/screen).                                  |
 * | `'Game'`    | Capture a game process or window, often using optimized game capture methods. |
 * | `'Window'`  | Capture a specific application window.                                        |
 * | `'Image'`   | Capture a specific image.                                                     |
 * | `'Color'`   | Capture a solid color screen.                                                 |
 *
 * @example
 * const source: CaptureSourceType = 'Game';
 */
type CaptureSourceType =
  /**
   * Capture the entire display (monitor/screen).
   */
  | 'Display'
  /**
   * Capture a game process or window, often using optimized game capture methods.
   */
  | 'Game'
  /**
   * Capture a specific application window.
   */
  | 'Window'
  /**
   * Capture a specific image.
   */
  | 'Image'
  /**
   * Capture a solid color screen.
   */
  | 'Color';



/**
 * Audio device available on the system.
 *
 * This interface is used to describe both input (e.g., microphones)
 * and output (e.g., speakers, headphones) audio devices.
 *
 * @example
 * const device: AudioDevice = {
 *   type: 'output',
 *   id: 'speakers-1',
 *   name: 'Realtek High Definition Audio',
 *   isDefault: true
 * };
 */
interface AudioDevice {
  /**
     * The type of the audio device (input or output).
     */
  readonly type: AudioDeviceType;

  /**
   * A unique identifier for the audio device.
   */
  readonly id: string;

  /**
   * A human-readable name for the audio device.
   */
  readonly name: string;

  /**
   * Whether this device is currently set as the system default.
   */
  readonly isDefault: boolean;
}

/**
 * The base `structure for an encoder, including codec and display name.
 *
 * This interface provides essential metadata about an encoder, typically used
 * to represent supported encoding options in a recording or streaming application.
 *
 * @example
 * const encoder: EncoderInfoBase = {
 *   codec: 'h264',
 *   name: 'NVIDIA NVENC H.264'
 * };
 */
interface EncoderInfoBase {
  /**
   * The codec identifier (e.g., `h264`, `aac`, `av1`) supported by the encoder.
   */
  readonly codec: string;

  /**
   * A human-readable name for the encoder (e.g., shown in UI).
   */
  readonly name: string;

  /**
   * Optional map of encoder-specific configuration properties, keyed by
   * setting name (e.g. `bitrate`, `rate_control`). Each property describes a
   * setting that can be adjusted for this encoder.
   *
   * Reported for both video and audio encoders.
   *
   * @see {@link EncoderProperty}
   */
  readonly properties?: Record<string, EncoderProperty>;
}

/**
 * Configurable property of an encoder.
 *
 * Used to describe encoder settings such as bitrates, presets, or modes.
 * Provides metadata to help display options in a UI or validate configuration.
 *
 * @example
 * // An enum-like setting - `values` lists every accepted value.
 * const rateControl: EncoderProperty = {
 *   default: 'CBR',
 *   description: 'Rate Control',
 *   values: ['CBR', 'CQP', 'VBR', 'CQVBR'],
 *   valuesDesc: ['CBR', 'CQP', 'VBR', 'CQVBR']
 * };
 *
 * @example
 * // A numeric range setting - no `values`; the range is min/max/step.
 * const bitrate: EncoderProperty = {
 *   default: 10000,
 *   description: 'Bitrate',
 *   min: 50,
 *   max: 4294967,
 *   step: 50
 * };
 */
interface EncoderProperty {
  /**
   * The default value for this encoder property.
   */
  readonly default?: any;

  /**
   * A human-readable explanation of the property's purpose.
   */
  readonly description: string;

  /**
   * The complete set of accepted values for this property, present only for
   * enum-like settings (e.g. `rate_control`, `preset`, `profile`, `tune`).
   * Useful for dropdowns or presets.
   *
   * Numeric range settings such as `bitrate`, `max_bitrate` or `keyint_sec`
   * do **not** report `values` - they describe their range through `min`,
   * `max` and `step` instead. An absent or single-entry `values` array
   * therefore does not mean the setting is restricted to one option.
   */
  readonly values?: (string | number)[];

  /**
   * Optional array of descriptions corresponding to the `values` array.
   * Helps provide additional context for each option.
   */
  readonly valuesDesc?: string[];

  /**
   * The smallest value this setting accepts.
   *
   * Reported for numeric settings only (`bitrate`, `keyint_sec`, `cqp`, ...);
   * enum-like settings use `values` instead.
   */
  readonly min?: number;

  /**
   * The largest value this setting accepts.
   *
   * Reported for numeric settings only.
   */
  readonly max?: number;

  /**
   * The granularity between accepted values.
   *
   * Reported for numeric settings only. A `bitrate` with a `step` of 50
   * accepts 50, 100, 150 and so on.
   */
  readonly step?: number;
}

/**
 * Supported audio encoder information.
 *
 * Extends the base encoder information with a specific encoder type identifier.
 * Useful for populating encoder selection menus or configuring audio output.
 *
 * @extends EncoderInfoBase
 *
 * @example
 * const audioEncoder: AudioEncoderInfo = {
 *   codec: 'aac',
 *   name: 'FFmpeg AAC Encoder',
 *   type: 'ffmpeg_aac',
 *   properties: {
 *     bitrate: { default: 128, description: 'Bitrate' }
 *   }
 * };
 */
interface AudioEncoderInfo extends EncoderInfoBase {
  /**
   * The identifier for the specific audio encoder type.
   * 
   * @see {@link kKnownAudioEncodersTypes}
   */
  readonly type: kKnownAudioEncodersTypes;
}



/**
 * Information for a supported video encoder.
 *
 * This interface extends `EncoderInfoBase` and adds the specific video encoder
 * type identifier and, for hardware encoders, the GPU vendor. Configurable
 * encoder settings are reported through the inherited `properties` map.
 *
 * @extends EncoderInfoBase
 *
 * @example
 * const encoderInfo: VideoEncoderInfo = {
 *   codec: 'h264',
 *   name: 'NVIDIA NVENC H.264',
 *   type: 'obs_nvenc_h264_tex',
 *   vendorId: 0x10DE,
 *   properties: {
 *     bitrate: { default: 10000, description: 'Bitrate' },
 *     rate_control: {
 *       default: 'CBR',
 *       description: 'Rate Control',
 *       values: ['CBR', 'CQP', 'VBR', 'CQVBR']
 *     }
 *   }
 * };
 */
interface VideoEncoderInfo extends EncoderInfoBase {
  /**
   * The identifier for the specific video encoder type.
   *
   * @see {@link kSupportedEncodersTypes}
   */
  readonly type: kSupportedEncodersTypes;

  /**
   * The PCI vendor ID of the GPU this hardware encoder runs on, matching
   * {@link AdapterInfo.vendorId}. Absent for software (CPU) encoders such as
   * `obs_x264`.
   *
   * @see {@link kGpuVendorId}
   */
  readonly vendorId?: kGpuVendorId;
}

/**
 * Why a video encoder can't be used.
 *
 * - `'driverOutdated'`: the GPU driver is too old for the encoder. Prompt the
 *   user to update the driver of the encoder's
 *   {@link VideoEncoderInfo.vendorId}; {@link AdapterInfo.driver} gives the
 *   version installed now.
 * - `'failed'`: any other failure.
 */
type kVideoEncoderInvalidReason = 'driverOutdated' | 'failed';

/**
 * A video encoder with whether it can be used.
 *
 * @see {@link VideoInformation.encodersV2}
 *
 * @example
 * const nvenc: VideoEncoderInfoV2 = {
 *   name: 'NVIDIA NVENC H.264',
 *   codec: 'h264',
 *   type: 'obs_nvenc_h264_tex',
 *   vendorId: 0x10DE,
 *   valid: false,
 *   invalidReason: 'driverOutdated'
 * };
 */
interface VideoEncoderInfoV2 extends VideoEncoderInfo {
  /**
   * False when the encoder failed its test and can't be used for a capture.
   */
  readonly valid: boolean;

  /**
   * Why the encoder can't be used. Set only when {@link valid} is false.
   *
   * @see {@link kVideoEncoderInvalidReason}
   */
  readonly invalidReason?: kVideoEncoderInvalidReason;
}


/**
 * Information about a GPU adapter (graphics device).
 *
 * This structure provides metadata such as adapter name, driver,
 * hardware-accelerated GPU scheduling (HAGS) support, and PCI vendor/device IDs.
 *
 * @example
 * const adapter: AdapterInfo = {
 *   index: 0,
 *   name: 'NVIDIA GeForce RTX 3080',
 *   driver: '546.33',
 *   hagsEnabled: true,
 *   hagsEnabledByDefault: false,
 *   vendorId: 0x10DE,
 *   deviceId: 0x2206
 * };
 */
interface AdapterInfo {
  /**
   * The index of the adapter (usually starts at 0 for the primary GPU).
   */
  readonly index: number;

  /**
   * The display name of the GPU adapter.
   */
  readonly name: string;

  /**
   * The version of the GPU driver currently installed.
   */
  readonly driver: string;

  /**
   * Indicates whether Hardware-Accelerated GPU Scheduling (HAGS) is currently enabled.
   */
  readonly hagsEnabled: boolean;

  /**
   * Indicates whether HAGS is enabled by default on this adapter.
   */
  readonly hagsEnabledByDefault: boolean;

  /**
   * The PCI vendor ID of the adapter, reported as a plain number.
   * Common values: 0x10DE (4318) NVIDIA, 0x1002 (4098) AMD, 0x8086 (32902) Intel.
   * Other vendors are possible (e.g. virtual display adapters), so this is a
   * `number` rather than {@link kGpuVendorId}.
   */
  readonly vendorId: number;

  /**
   * The PCI device ID of the adapter, identifying the GPU model within its vendor.
   */
  readonly deviceId: number;
}


/**
 * Information about the complete audio configuration,
 * including input/output devices and supported audio encoders.
 *
 * Useful for initializing or inspecting audio capture and encoding settings
 * in applications such as screen recorders or streaming tools.
 *
 * @example
 * const audioInfo: AudioInformation = {
 *   inputDevices: [...],
 *   outputDevices: [...],
 *   encoders: [...],
 *   defaultEncoder: 'ffmpeg_aac'
 * };
 */
interface AudioInformation {
  /**
   * A list of available input audio devices (e.g., microphones).
   * 
   * @see {@link AudioDevice}
   */
  readonly inputDevices: AudioDevice[];

  /**
   * A list of available output audio devices (e.g., speakers, headphones).
   * 
   * @see {@link AudioDevice}
   */
  readonly outputDevices: AudioDevice[];

  /**
   * A list of supported audio encoders available for use.
   * 
   * @see {@link AudioEncoderInfo}
   */
  readonly encoders: AudioEncoderInfo[];

  /**
   * The identifier of the default audio encoder.
   * 
   * @see {@link kKnownAudioEncodersTypes}
   */
  readonly defaultEncoder: kKnownAudioEncodersTypes;
}


/**
 * Information about a display monitor connected to the system.
 *
 * This interface provides technical and user facing properties such as DPI,
 * resolution, display identifiers, and whether it is the primary monitor.
 *
 * @example
 * const monitor: MonitorInfo = {
 *   adapterIndex: 0,
 *   id: 'MONITOR\\GSM5B10\\{4d36e96e-e325-11ce-bfc1-08002be10318}_0',
 *   altId: 'DISPLAY1',
 *   dpi: 1.25,
 *   attachedToDesktop: true,
 *   friendlyName: 'LG UltraFine 4K',
 *   refreshRate: 60,
 *   rect: { top: 0, left: 0, width: 3840, height: 2160 },
 *   isPrimary: true,
 *   displayIndex: 0
 * };
 */
interface MonitorInfo {
  /**
   * Index of the GPU adapter this monitor is connected to.
   */
  readonly adapterIndex: number;

  /**
   * The full device path or system identifier for the monitor.
   */
  readonly id: string;

  /**
   * An alternative, usually simplified, identifier (e.g., DISPLAY1).
   */
  readonly altId: string;

  /**
   * Display scale factor (system DPI / 96), not a DPI value.
   * `1` = 100%, `1.25` = 125%, `2` = 200%.
   */
  readonly dpi: number;

  /**
   * Indicates whether the monitor is currently attached to the desktop.
   */
  readonly attachedToDesktop: boolean;

  /**
   * A user-friendly name for the monitor (e.g., model name).
   */
  readonly friendlyName: string;

  /**
   * The refresh rate of the monitor in Hz.
   */
  readonly refreshRate: number;

  /**
   * The bounding rectangle of the monitor on the virtual screen.
   */
  readonly rect: Rect;

  /**
   * Whether this monitor is set as the system’s primary display.
   */
  readonly isPrimary: boolean;

  /**
   * The display index assigned to this monitor by the system.
   */
  readonly displayIndex: number;
}

/**
 * Information about the complete video configuration available in the system,
 * including supported video encoders and GPU adapters.
 *
 * Useful for configuring video recording or streaming pipelines,
 * and for providing user-selectable encoder and adapter options.
 *
 * @example
 * const videoInfo: VideoInformation = {
 *   encoders: [...],
 *   adapters: [...],
 *   defaultEncoder: 'obs_nvenc_h264_tex'
 * };
 * 
 */
interface VideoInformation {
  /**
   * A list of supported video encoders that can be used for recording or streaming.
   *
   * @deprecated Use {@link encodersV2}. This lists only the valid encoders:
   * the same as `encodersV2` filtered by `valid`.
   *
   * @see VideoEncoderInfo
   */
  readonly encoders: VideoEncoderInfo[];

  /**
   * Every video encoder, each marked `valid`, with an `invalidReason` when it
   * can't be used (for example `'driverOutdated'`, to prompt the user to
   * update the GPU driver). Choose an encoder from the valid ones.
   *
   * Absent with a recorder older than this field.
   *
   * @see VideoEncoderInfoV2
   */
  readonly encodersV2?: VideoEncoderInfoV2[];

  /**
   * A list of GPU adapters available on the system.
   *
   * @see AdapterInfo
   */
  readonly adapters: AdapterInfo[];

  /**
   * The identifier of the default video encoder selected by the system.
   *
   * @see kSupportedEncodersTypes
   */
  readonly defaultEncoder: kSupportedEncodersTypes;
}

/**
 * Information about the current Xbox Game DVR state on the system.
 *
 * Xbox Game DVR captures game video in the background and can interfere with
 * recording. This interface reports whether it is active and the underlying
 * registry values that drive it.
 *
 * @example
 * const dvr: XboxDVRInfo = {
 *   enabled: true,
 *   appCaptureEnabled: true,
 *   gameDVREnabled: false
 * };
 */
interface XboxDVRInfo {
  /**
   * `true` if Xbox Game DVR is active via either capture path
   * (`appCaptureEnabled || gameDVREnabled`).
   */
  readonly enabled: boolean;

  /**
   * The `AppCaptureEnabled` registry value.
   */
  readonly appCaptureEnabled: boolean;

  /**
   * The `GameDVR_Enabled` registry value.
   */
  readonly gameDVREnabled: boolean;
}

/**
 * Information about the complete recording configuration for the current system.
 *
 * This includes audio device and encoder information, video encoder and GPU adapter details,
 * and connected monitor metadata. Useful for setting up and validating a full recording session.
 *
 * @example
 * const config: RecordingInformation = {
 *   audio: { ... },
 *   video: { ... },
 *   monitors: [ ... ]
 * };
 *
 */
interface RecordingInformation {
  /**
   * Audio-related configuration, including input/output devices and encoders.
   *
   * @see AudioInformation
   */
  audio: AudioInformation;

  /**
   * Video-related configuration, including available encoders and GPU adapters.
   *
   * @see VideoInformation
   */
  video: VideoInformation;

  /**
   * A list of monitors currently connected to the system.
   *
   * @see MonitorInfo
   */
  monitors: MonitorInfo[];

  /**
   * The current Xbox Game DVR state on the system.
   *
   * @see XboxDVRInfo
   */
  xboxDVR: XboxDVRInfo;
}




/**
 * Video file format options used for recording or exporting.
 *
 * Each format may offer different tradeoffs in terms of compatibility, streaming support,
 * compression, or support for advanced features like fragmentation or hybrid modes.
 *
 * | Value              | Description                                                                            |
 * | ------------------ | -------------------------------------------------------------------------------------- |
 * | `'fragmented_mp4'` | Fragmented MP4 — Ideal for adaptive streaming and progressive download scenarios.      |
 * | `'fragmented_mov'` | Fragmented MOV — Similar to fragmented MP4 but uses the .mov container format.         |
 * | `'mp4'`            | Standard MP4 — Widely supported container for high-quality compressed video and audio. |
 * | `'flv'`            | FLV — Flash Video format, legacy support for some live streaming services.             |
 * | `'mkv'`            | MKV — Matroska container supporting multiple audio, video, and subtitle tracks.        |
 * | `'mov'`            | MOV — Apple's QuickTime format, often used in macOS video workflows.                   |
 * | `'mpegts'`         | MPEG-TS — Transport stream format suitable for broadcasting or continuous streaming.   |
 * | `'hls'`            | HLS — HTTP Live Streaming; produces a playlist with segmented video chunks.            |
 * | `'hybrid_mp4'`     | Hybrid MP4 — A format combining fragmented and standard MP4 traits for compatibility.  |
 * | `'hybrid_mov'`     | Hybrid MOV — The same crash-safe writer as Hybrid MP4, in a .mov file (H.264/HEVC only). |
 *
 * @example
 * const format: kFileFormat = 'mp4';
 */
type kFileFormat =
  /**
   * Fragmented MP4 — Ideal for adaptive streaming and progressive download scenarios.
   */
  | 'fragmented_mp4'

  /**
   * Fragmented MOV — Similar to fragmented MP4 but uses the .mov container format.
   */
  | 'fragmented_mov'

  /**
   * Standard MP4 — Widely supported container for high-quality compressed video and audio.
   */
  | 'mp4'

  /**
   * FLV — Flash Video format, legacy support for some live streaming services.
   */
  | 'flv'

  /**
   * MKV — Matroska container supporting multiple audio, video, and subtitle tracks.
   */
  | 'mkv'

  /**
   * MOV — Apple's QuickTime format, often used in macOS video workflows.
   */
  | 'mov'

  /**
   * MPEG-TS — Transport stream format suitable for broadcasting or continuous streaming.
   */
  | 'mpegts'

  /**
   * HLS — HTTP Live Streaming; produces a playlist with segmented video chunks.
   */
  | 'hls'

  /**
   * Hybrid MP4 — A format combining fragmented and standard MP4 traits for compatibility.
   */
  | 'hybrid_mp4'

  /**
   * Hybrid MOV — The same crash-safe writer as Hybrid MP4, writing a `.mov`
   * file (for editing tools that prefer QuickTime files). H.264 and HEVC
   * only: AV1 is refused at start.
   *
   * @since 0.34.0
   */
  | 'hybrid_mov';

/**
 * Supported video color formats used during video encoding or capture.
 *
 * Each format defines how color and luminance information is represented in memory.
 * Choice of format can affect performance, quality, and hardware compatibility.
 *
 * | Value    | Description                                                                                                                 |
 * | -------- | --------------------------------------------------------------------------------------------------------------------------- |
 * | `'NV12'` | 8-bit YUV format with planar Y and interleaved UV planes. Commonly used in hardware-accelerated video processing.           |
 * | `'I420'` | 8-bit planar YUV format with 4:2:0 chroma subsampling. Widely supported and efficient for compression.                      |
 * | `'I444'` | 8-bit planar YUV format with full 4:4:4 chroma (no subsampling). Offers highest color fidelity, useful for post-production. |
 * | `'P010'` | 10-bit packed YUV 4:2:0 format. Suitable for high dynamic range (HDR) workflows.                                            |
 * | `'I010'` | 10-bit planar YUV 4:2:0 format. Provides better color depth while retaining planar layout.                                  |
 * | `'P216'` | 16-bit packed YUV 4:2:2 format. Offers higher color resolution, used in professional capture scenarios.                     |
 * | `'P416'` | 16-bit packed YUV 4:4:4 format. Ideal for precise color reproduction and advanced editing.                                  |
 * | `'BGRA'` | 8-bit packed RGB format with alpha channel. Used in real-time rendering and desktop capture.                                |
 *
 * @example
 * const colorFormat: kVideoColorFormat = 'NV12';
 */
type kVideoColorFormat =
  /**
   * NV12 — 8-bit YUV format with planar Y and interleaved UV planes.
   * Commonly used in hardware-accelerated video processing.
   */
  | 'NV12'

  /**
   * I420 — 8-bit planar YUV format with 4:2:0 chroma subsampling.
   * Widely supported and efficient for compression.
   */
  | 'I420'

  /**
   * I444 — 8-bit planar YUV format with full 4:4:4 chroma (no subsampling).
   * Offers highest color fidelity, useful for post-production.
   */
  | 'I444'

  /**
   * P010 — 10-bit packed YUV 4:2:0 format.
   * Suitable for high dynamic range (HDR) workflows.
   */
  | 'P010'

  /**
   * I010 — 10-bit planar YUV 4:2:0 format.
   * Provides better color depth while retaining planar layout.
   */
  | 'I010'

  /**
   * P216 — 16-bit packed YUV 4:2:2 format.
   * Offers higher color resolution, used in professional capture scenarios.
   */
  | 'P216'

  /**
   * P416 — 16-bit packed YUV 4:4:4 format.
   * Ideal for precise color reproduction and advanced editing.
   */
  | 'P416'

  /**
   * BGRA — 8-bit packed RGB format with alpha channel.
   * Used in real-time rendering and desktop capture.
   */
  | 'BGRA';


/**
 * Defines the color specification used for encoding or rendering video.
 *
 * These color specs represent standardized color spaces and transfer functions
 * used in video encoding pipelines. Choosing the appropriate spec impacts color
 * accuracy and display compatibility, especially for HDR or broadcast workflows.
 *
 * | Value       | Description                                                                                                                    |
 * | ----------- | ------------------------------------------------------------------------------------------------------------------------------ |
 * | `'sRGB'`    | Standard RGB color space used for web content and computer monitors. Matches the typical display profile of non-HDR screens.   |
 * | `'709'`     | Rec. 709 color space used for HDTV and most modern video production. Offers better color range and gamma than older standards. |
 * | `'601'`     | Rec. 601 color space used in standard-definition television (SDTV). Suitable for legacy content or older broadcast systems.    |
 * | `'2100PQ'`  | Rec. 2100 color spec using PQ (Perceptual Quantizer) transfer function. Used for HDR10 and other HDR video delivery standards. |
 * | `'2100HLG'` | Rec. 2100 color spec using HLG (Hybrid Log-Gamma) transfer function. HDR-compatible and backward-compatible with SDR displays. |
 *
 * @example
 * const colorSpec: kVideoColorSpec = '709';
 */
type kVideoColorSpec =
  /**
   * sRGB — Standard RGB color space used for web content and computer monitors.
   * Matches the typical display profile of non-HDR screens.
   */
  | 'sRGB'

  /**
   * 709 — Rec. 709 color space used for HDTV and most modern video production.
   * Offers better color range and gamma than older standards.
   */
  | '709'

  /**
   * 601 — Rec. 601 color space used in standard-definition television (SDTV).
   * Suitable for legacy content or older broadcast systems.
   */
  | '601'

  /**
   * 2100PQ — Rec. 2100 color spec using PQ (Perceptual Quantizer) transfer function.
   * Used for HDR10 and other HDR video delivery standards.
   */
  | '2100PQ'

  /**
   * 2100HLG — Rec. 2100 color spec using HLG (Hybrid Log-Gamma) transfer function.
   * HDR-compatible and backward-compatible with SDR displays.
   */
  | '2100HLG';

/**
 * Specifies the color range used during video capture or encoding.
 *
 * This setting determines how color values are scaled, which impacts brightness
 * and contrast. It is important to match the color range to the target display
 * or encoder to avoid washed-out or crushed colors.
 *
 * | Value       | Description                                                                                              |
 * | ----------- | -------------------------------------------------------------------------------------------------------- |
 * | `'Partial'` | Uses limited color range (typically 16–235 for luma), common in broadcast and traditional video content. |
 * | `'Full'`    | Uses the full color range (0–255), typical for computer monitors and PC gaming content.                  |
 *
 * @example
 * const range: kVideoColorRange = 'Full';
 */
type kVideoColorRange =
  /**
   * Partial — Uses limited color range (typically 16–235 for luma),
   * common in broadcast and traditional video content.
   */
  | 'Partial'

  /**
   * Full — Uses the full color range (0–255),
   * typical for computer monitors and PC gaming content.
   */
  | 'Full';

/**
 * Defines supported AMD encoder rate control methods.
 *
 * Rate control modes determine how bitrate is managed during video encoding,
 * affecting quality, file size, and encoding performance.
 * These values are specific to AMD's video encoding capabilities.
 *
 * | Value       | Description                                                                                                             |
 * | ----------- | ----------------------------------------------------------------------------------------------------------------------- |
 * | `'CBR'`     | Constant Bitrate. Maintains a fixed bitrate for consistent file size and streaming bandwidth.                           |
 * | `'CQP'`     | Constant Quantization Parameter. Uses a fixed quantizer value, offering consistent visual quality but variable bitrate. |
 * | `'VBR'`     | Variable Bitrate. Bitrate adjusts based on complexity of the content, balancing quality and size.                       |
 * | `'VBR_LAT'` | Variable Bitrate with low-latency tuning. Optimized for low-latency scenarios like real-time streaming.                 |
 * | `'QVBR'`    | Quality-defined Variable Bitrate. Maintains a target visual quality level rather than a specific bitrate.               |
 * | `'HQVBR'`   | High-Quality Variable Bitrate. Prioritizes visual fidelity while allowing variable bitrate.                             |
 * | `'HQCBR'`   | High-Quality Constant Bitrate. Delivers consistent bitrate while maximizing encoding quality.                           |
 *
 * @example
 * const rateControl: kAMDEncoderRateControl = 'CBR';
 */
type kAMDEncoderRateControl =
  /**
   * CBR — Constant Bitrate.
   * Maintains a fixed bitrate for consistent file size and streaming bandwidth.
   */
  | 'CBR'

  /**
   * CQP — Constant Quantization Parameter.
   * Uses a fixed quantizer value, offering consistent visual quality but variable bitrate.
   */
  | 'CQP'

  /**
   * VBR — Variable Bitrate.
   * Bitrate adjusts based on complexity of the content, balancing quality and size.
   */
  | 'VBR'

  /**
   * VBR_LAT — Variable Bitrate with low-latency tuning.
   * Optimized for low-latency scenarios like real-time streaming.
   */
  | 'VBR_LAT'

  /**
   * QVBR — Quality-defined Variable Bitrate.
   * Maintains a target visual quality level rather than a specific bitrate.
   */
  | 'QVBR'

  /**
   * HQVBR — High-Quality Variable Bitrate.
   * Prioritizes visual fidelity while allowing variable bitrate.
   */
  | 'HQVBR'

  /**
   * HQCBR — High-Quality Constant Bitrate.
   * Delivers consistent bitrate while maximizing encoding quality.
   */
  | 'HQCBR';

/**
 * Specifies the encoding performance preset for AMD hardware encoders.
 *
 * These presets control the balance between encoding speed and visual quality.
 * Useful when tuning encoder behavior for different use cases such as streaming or local recording.
 *
 * | Value        | Description                                                                                                       |
 * | ------------ | ----------------------------------------------------------------------------------------------------------------- |
 * | `'quality'`  | Prioritizes the best possible image quality. May result in slower encoding speeds.                                |
 * | `'balanced'` | Offers a tradeoff between quality and speed. Suitable for most general-purpose use cases.                         |
 * | `'speed'`    | Optimized for fastest encoding performance. May reduce image quality in favor of lower latency and CPU/GPU usage. |
 *
 * @example
 * const preset: kAMDEncoderPreset = 'balanced';
 */
type kAMDEncoderPreset =
  /**
   * `quality` — Prioritizes the best possible image quality.
   * May result in slower encoding speeds.
   */
  | 'quality'

  /**
   * `balanced` — Offers a tradeoff between quality and speed.
   * Suitable for most general-purpose use cases.
   */
  | 'balanced'

  /**
   * `speed` — Optimized for fastest encoding performance.
   * May reduce image quality in favor of lower latency and CPU/GPU usage.
   */
  | 'speed';

/**
 * Defines available encoding presets for AMD AV1 hardware encoders.
 *
 * This type extends the standard AMD encoder presets with an additional
 * `highQuality` option, specific to AV1 encoding, providing enhanced quality settings.
 *
 * Useful for selecting the appropriate tradeoff between encoding speed and visual fidelity
 * when using the AV1 codec on supported AMD hardware.
 *
 * @example
 * const preset: kAMDEncoderPresetAV1 = 'highQuality';
 *
 * @see kAMDEncoderPreset
 */
type kAMDEncoderPresetAV1 = kAMDEncoderPreset | 'highQuality';

/**
 * Specifies the AV1 encoding profile for AMD hardware encoders.
 *
 * Encoding profiles define the set of coding tools and constraints used during video compression.
 * The `main` profile is currently the primary and most widely supported AV1 profile.
 *
 * @example
 * const profile: kAMDEncoderProfileAV1 = 'main';
 */
type kAMDEncoderProfileAV1 = 'main';



/**
 * Specifies the H.264 encoding profiles supported by AMD hardware encoders.
 *
 * Encoding profiles define the feature set and capabilities used during compression,
 * impacting compatibility, quality, and efficiency. This type includes standard H.264 profiles,
 * as well as the AV1 `main` profile reused for structural consistency.
 *
 * | Value                              | Description                                                                                                                              |
 * | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
 * | `kAMDEncoderProfileAV1` (`'main'`) | The AV1 main profile reused here for structural consistency. Typically not used with H.264 but may appear in shared configuration types. |
 * | `'high'`                           | Offers the best visual quality and compression efficiency. Commonly used for high-definition video applications.                         |
 * | `'baseline'`                       | Provides the most basic H.264 features. Suitable for low-complexity or real-time encoding scenarios.                                     |
 *
 * @example
 * const profile: kAMDEncoderProfile264 = 'high';
 *
 * @see kAMDEncoderProfileAV1
 */
type kAMDEncoderProfile264 =
  /**
   * `main` — The AV1 main profile reused here for structural consistency.
   * Typically not used with H.264 but may appear in shared configuration types.
   */
  | kAMDEncoderProfileAV1

  /**
   * `high` — Offers the best visual quality and compression efficiency.
   * Commonly used for high-definition video applications.
   */
  | 'high'

  /**
   * `baseline` — Provides the most basic H.264 features.
   * Suitable for low-complexity or real-time encoding scenarios.
   */
  | 'baseline';

/**
 * Specifies the rate control modes supported by NVIDIA's NVENC encoder.
 *
 * Rate control modes define how the encoder manages bitrate and quality.
 * Choosing the appropriate mode depends on the desired balance between quality, file size, and real-time performance.
 *
 * | Value        | Description                                                                                                                                |
 * | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
 * | `'CBR'`      | Constant Bitrate. Maintains a consistent bitrate throughout the recording. Useful for streaming and bandwidth-limited scenarios.           |
 * | `'CQP'`      | Constant Quantization Parameter. Prioritizes visual quality by keeping a consistent quantization level. File sizes may vary significantly. |
 * | `'VBR'`      | Variable Bitrate. Adjusts bitrate dynamically based on scene complexity. Provides better compression but less predictability in file size. |
 * | `'CQVBR'`    | Constrained Quality VBR. Targets a quality level (`target_quality`) while respecting `max_bitrate`.                                        |
 * | `'lossless'` | Encodes without compression loss. Produces very high-quality output at the cost of large file sizes.                                       |
 *
 * These values are **case-sensitive**: NVENC compares `CQP` and `lossless`
 * exactly as spelled here. Any value it does not recognize falls back to `CBR`
 * silently, with no error - so pass these strings verbatim and do not
 * upper- or lower-case them.
 *
 * @example
 * const rateControl: kNVENCEncoderRateControl = 'CQP';
 */
type kNVENCEncoderRateControl =
  /**
   * `CBR` — Constant Bitrate. Maintains a consistent bitrate throughout the recording.
   * Useful for streaming and bandwidth-limited scenarios.
   */
  | 'CBR'

  /**
   * `CQP` — Constant Quantization Parameter. Prioritizes visual quality by keeping a consistent quantization level.
   * File sizes may vary significantly.
   */
  | 'CQP'

  /**
   * `VBR` — Variable Bitrate. Adjusts bitrate dynamically based on scene complexity.
   * Provides better compression but less predictability in file size.
   */
  | 'VBR'

  /**
   * `CQVBR` — Constrained Quality VBR. Targets the quality level given by
   * `target_quality` while keeping within `max_bitrate`.
   */
  | 'CQVBR'

  /**
   * `lossless` — Encodes without compression loss.
   * Produces very high-quality output at the cost of large file sizes.
   *
   * Lower-case by design: NVENC matches this value case-sensitively.
   */
  | 'lossless';

/**
 * Specifies the multipass encoding mode for NVIDIA's NVENC encoder.
 *
 * Multipass encoding improves visual quality by analyzing the video in multiple passes
 * to better allocate bitrate and compression decisions.
 *
 * | Value        | Description                                                                                                                   |
 * | ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
 * | `'qres'`     | Quarter-resolution first pass followed by full-resolution encoding. Offers a good balance between speed and improved quality. |
 * | `'fullres'`  | Full-resolution multipass encoding. Produces the highest quality results but increases encoding time.                         |
 * | `'disabled'` | Multipass is turned off. Results in faster encoding at the potential cost of lower quality.                                   |
 *
 * @example
 * const multipass: kNVENCEncoderMultipass = 'qres';
 */
type kNVENCEncoderMultipass =
  /**
   * `qres` — Quarter-resolution first pass followed by full-resolution encoding.
   * Offers a good balance between speed and improved quality.
   */
  | 'qres'

  /**
   * `fullres` — Full-resolution multipass encoding.
   * Produces the highest quality results but increases encoding time.
   */
  | 'fullres'

  /**
   * `disabled` — Multipass is turned off.
   * Results in faster encoding at the potential cost of lower quality.
   */
  | 'disabled';

/**
 * Specifies tuning presets for NVIDIA's NVENC encoder.
 *
 * Tuning presets allow the encoder to optimize for specific use cases like high quality or low latency,
 * adjusting internal settings accordingly.
 *
 * | Value   | Description                                                                                                                    |
 * | ------- | ------------------------------------------------------------------------------------------------------------------------------ |
 * | `'hq'`  | High Quality. Prioritizes visual quality over latency. Ideal for recording or broadcasting when minimal delay is not critical. |
 * | `'ll'`  | Low Latency. Balances quality and latency. Suitable for interactive streaming and real-time applications.                      |
 * | `'ull'` | Ultra Low Latency. Minimizes delay as much as possible. Best used in competitive gaming or remote control scenarios.           |
 * | `'uhq'` | Ultra High Quality. Best quality, highest GPU cost. Turing or later GPUs. H.264 and AV1 since 0.34.0 (HEVC before).            |
 *
 * @example
 * const tuning: kNVENCEncoderTuning = 'll';
 */
type kNVENCEncoderTuning =
  /**
   * `uhq` — Ultra High Quality. Best quality at the highest GPU cost.
   * Turing or later GPUs. Before 0.34.0, HEVC only.
   *
   * @since 0.34.0
   */
  | 'uhq'

  /**
   * `hq` — High Quality. Prioritizes visual quality over latency.
   * Ideal for recording or broadcasting when minimal delay is not critical.
   */
  | 'hq'

  /**
   * `ll` — Low Latency. Balances quality and latency.
   * Suitable for interactive streaming and real-time applications.
   */
  | 'll'

  /**
   * `ull` — Ultra Low Latency. Minimizes delay as much as possible.
   * Best used in competitive gaming or remote control scenarios.
   */
  | 'ull';

/**
 * Controls the H.264 bitstream profile used by NVENC,
 * affecting decoder compatibility and compression efficiency. `main` is the
 * broad-compatibility choice and is commonly the default in OBS for NVENC.
 */
type kNVENCEncoderProfile = 'main';

/**
 * Specifies the supported H.264 encoding profiles for NVIDIA's NVENC encoder.
 *
 * These profiles determine the features used in encoding and the compatibility of the resulting stream or file.
 * This type extends the base `kNVENCEncoderProfile` and includes commonly used H.264 profiles.
 *
 * | Value                             | Description                                                                                                          |
 * | --------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
 * | `kNVENCEncoderProfile` (`'main'`) | Base set of encoder profiles (e.g., `main`). May include additional shared or AV1-specific variants.                 |
 * | `'high'`                          | Supports the most advanced H.264 features. Recommended for high-definition video with better compression efficiency. |
 * | `'baseline'`                      | Basic H.264 profile with minimal compression features. Best for low-latency and real-time video applications.        |
 * | `'high10'`                        | 10-bit H.264 (needs a 10-bit capable GPU and a 10-bit color format; since 0.34.0). Limited player support.          |
 *
 * @example
 * const profile: kNVENCEncoderProfile264 = 'high';
 *
 * @see kNVENCEncoderProfile
 */
type kNVENCEncoderProfile264 =
  /**
   * `kNVENCEncoderProfile` — Base set of encoder profiles (e.g., `main`).
   * May include additional shared or AV1-specific variants.
   */
  | kNVENCEncoderProfile

  /**
   * `high` — Supports the most advanced H.264 features.
   * Recommended for high-definition video with better compression efficiency.
   */
  | 'high'

  /**
   * `baseline` — Basic H.264 profile with minimal compression features.
   * Best for low-latency and real-time video applications.
   */
  | 'baseline'

  /**
   * `high10` — 10-bit H.264. Needs a 10-bit capable GPU and a 10-bit color
   * format. Many players cannot decode it.
   *
   * @since 0.34.0
   */
  | 'high10';

/**
 * Specifies the supported HEVC (H.265) encoding profiles for NVIDIA's NVENC encoder.
 *
 * These profiles determine the compression capabilities, color depth, and compatibility of the HEVC stream.
 * This type extends `kNVENCEncoderProfile` and includes 10-bit support via `main10`.
 *
 * | Value                             | Description                                                                              |
 * | --------------------------------- | ---------------------------------------------------------------------------------------- |
 * | `kNVENCEncoderProfile` (`'main'`) | Base HEVC profile, typically includes `main`. Suitable for standard 8-bit HEVC encoding. |
 * | `'main10'`                        | Enables 10-bit color depth for enhanced video quality and HDR compatibility.             |
 *
 * @example
 * const profile: kNVENCEncoderProfileHEVC = 'main10';
 *
 * @see kNVENCEncoderProfile
 */
type kNVENCEncoderProfileHEVC =
  /**
   * `kNVENCEncoderProfile` — Base HEVC profile, typically includes `main`.
   * Suitable for standard 8-bit HEVC encoding.
   */
  | kNVENCEncoderProfile

  /**
   * `main10` — Enables 10-bit color depth for enhanced video quality and HDR compatibility.
   */
  | 'main10';

/**
 * Specifies the available rate control modes for the x264 encoder.
 *
 * Rate control modes determine how the encoder manages bitrate and quality over time.
 * Each mode offers a different balance between output file size, quality, and encoding speed.
 *
 * | Value   | Description                                                                                                                                                  |
 * | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
 * | `'CBR'` | Constant Bitrate. Maintains a fixed bitrate throughout encoding. Useful for streaming where bandwidth predictability is important.                           |
 * | `'ABR'` | Average Bitrate. Tries to maintain a target average bitrate across the whole stream. Balances quality and file size over long durations.                     |
 * | `'VBR'` | Variable Bitrate. Allows the bitrate to vary depending on frame complexity. Offers better quality at lower file sizes, but less predictable bandwidth usage. |
 * | `'CRF'` | Constant Rate Factor. Targets a consistent visual quality instead of bitrate. Ideal for scenarios where quality is more important than file size.            |
 *
 * @example
 * const rateControl: kX264EncoderRateControl = 'CRF';
 */
type kX264EncoderRateControl =
  /**
   * `CBR` — Constant Bitrate. Maintains a fixed bitrate throughout encoding.
   * Useful for streaming where bandwidth predictability is important.
   */
  | 'CBR'

  /**
   * `ABR` — Average Bitrate. Tries to maintain a target average bitrate across the whole stream.
   * Balances quality and file size over long durations.
   */
  | 'ABR'

  /**
   * `VBR` — Variable Bitrate. Allows the bitrate to vary depending on frame complexity.
   * Offers better quality at lower file sizes, but less predictable bandwidth usage.
   */
  | 'VBR'

  /**
   * `CRF` — Constant Rate Factor. Targets a consistent visual quality instead of bitrate.
   * Ideal for scenarios where quality is more important than file size.
   */
  | 'CRF';

/**
 * Specifies the H.264 encoding profiles available for the x264 encoder.
 *
 * Encoding profiles define the set of features used for compression and compatibility
 * with various playback devices and streaming platforms.
 *
 * | Value        | Description                                                                                                                         |
 * | ------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
 * | `''`         | Default profile. Lets the encoder decide which profile to use automatically.                                                        |
 * | `'baseline'` | Provides basic H.264 features. Suitable for low-complexity, real-time, or legacy device compatibility scenarios.                    |
 * | `'main'`     | Supports interlaced video and enhanced compression. Recommended for general-purpose encoding with balanced quality and performance. |
 * | `'high'`     | Enables advanced compression features for better video quality. Ideal for HD content, streaming, or high-quality recording.         |
 *
 * @example
 * const profile: kX264EncoderProfile = 'high';
 */
type kX264EncoderProfile =
  /**
   * `''` — Default profile. Lets the encoder decide which profile to use automatically.
   */
  | ''

  /**
   * `baseline` — Provides basic H.264 features.
   * Suitable for low-complexity, real-time, or legacy device compatibility scenarios.
   */
  | 'baseline'

  /**
   * `main` — Supports interlaced video and enhanced compression.
   * Recommended for general-purpose encoding with balanced quality and performance.
   */
  | 'main'

  /**
   * `high` — Enables advanced compression features for better video quality.
   * Ideal for HD content, streaming, or high-quality recording.
   */
  | 'high';



/**
 * Specifies the tuning presets for the x264 encoder.
 *
 * Tuning options help optimize the encoder's performance for specific types of content or use cases.
 * These settings adjust internal compression behavior and rate-distortion tradeoffs.
 *
 * | Value           | Description                                                                                                  |
 * | --------------- | ------------------------------------------------------------------------------------------------------------ |
 * | `''`            | Default. No tuning applied; encoder uses standard compression behavior.                                      |
 * | `'film'`        | Optimizes for live-action, natural footage. Preserves fine grain and cinematic detail.                       |
 * | `'animation'`   | Optimizes for animated content. Enhances compression of solid colors and repetitive patterns.                |
 * | `'grain'`       | Preserves film grain. Reduces temporal blurring at the cost of larger file sizes.                            |
 * | `'stillimage'`  | Optimizes for individual image compression. Suitable for slideshow or low-motion content.                    |
 * | `'psnr'`        | Optimizes for peak signal-to-noise ratio (PSNR). Prioritizes objective video quality metrics.                |
 * | `'ssim'`        | Optimizes for structural similarity index (SSIM). Targets better perceptual quality over raw pixel accuracy. |
 * | `'fastdecode'`  | Reduces computational load on decoders. Disables features that are hard to decode quickly.                   |
 * | `'zerolatency'` | Minimizes latency for real-time streaming. Reduces buffering and introduces faster frame delivery.           |
 *
 * @example
 * const tune: kX264EncoderTune = 'animation';
 */
type kX264EncoderTune =
  /**
   * `''` — Default. No tuning applied; encoder uses standard compression behavior.
   */
  | ''

  /**
   * `film` — Optimizes for live-action, natural footage.
   * Preserves fine grain and cinematic detail.
   */
  | 'film'

  /**
   * `animation` — Optimizes for animated content.
   * Enhances compression of solid colors and repetitive patterns.
   */
  | 'animation'

  /**
   * `grain` — Preserves film grain.
   * Reduces temporal blurring at the cost of larger file sizes.
   */
  | 'grain'

  /**
   * `stillimage` — Optimizes for individual image compression.
   * Suitable for slideshow or low-motion content.
   */
  | 'stillimage'

  /**
   * `psnr` — Optimizes for peak signal-to-noise ratio (PSNR).
   * Prioritizes objective video quality metrics.
   */
  | 'psnr'

  /**
   * `ssim` — Optimizes for structural similarity index (SSIM).
   * Targets better perceptual quality over raw pixel accuracy.
   */
  | 'ssim'

  /**
   * `fastdecode` — Reduces computational load on decoders.
   * Disables features that are hard to decode quickly.
   */
  | 'fastdecode'

  /**
   * `zerolatency` — Minimizes latency for real-time streaming.
   * Reduces buffering and introduces faster frame delivery.
   */
  | 'zerolatency';

/**
 * Specifies the encoding speed and compression efficiency preset for the x264 encoder.
 *
 * Faster presets use less CPU but result in lower compression efficiency (larger files),
 * while slower presets use more CPU to produce better compression and quality.
 *
 * | Value         | Description                                                                                                   |
 * | ------------- | ------------------------------------------------------------------------------------------------------------- |
 * | `'ultrafast'` | Lowest CPU usage and fastest encoding speed. Produces larger file sizes and lower compression quality.        |
 * | `'superfast'` | Very fast encoding with slightly better compression than `ultrafast`.                                         |
 * | `'veryfast'`  | A good balance between speed and quality. Commonly used default setting.                                      |
 * | `'faster'`    | Slightly slower than `veryfast` with improved compression.                                                    |
 * | `'fast'`      | Offers better compression efficiency than `faster` at the cost of more CPU.                                   |
 * | `'medium'`    | Default preset for x264. Balances speed and quality effectively.                                              |
 * | `'slow'`      | Slower encoding for better compression and video quality.                                                     |
 * | `'slower'`    | Even better compression at the cost of more processing time.                                                  |
 * | `'veryslow'`  | Maximizes compression efficiency and visual quality. Suitable for archival or final delivery.                 |
 * | `'placebo'`   | Insanely slow with minimal improvement over `veryslow`. Generally not recommended due to diminishing returns. |
 *
 * @example
 * const preset: kX264EncoderPreset = 'veryfast';
 */
type kX264EncoderPreset =
  /**
   * `ultrafast` — Lowest CPU usage and fastest encoding speed.
   * Produces larger file sizes and lower compression quality.
   */
  | 'ultrafast'

  /**
   * `superfast` — Very fast encoding with slightly better compression than `ultrafast`.
   */
  | 'superfast'

  /**
   * `veryfast` — A good balance between speed and quality.
   * Commonly used default setting.
   */
  | 'veryfast'

  /**
   * `faster` — Slightly slower than `veryfast` with improved compression.
   */
  | 'faster'

  /**
   * `fast` — Offers better compression efficiency than `faster` at the cost of more CPU.
   */
  | 'fast'

  /**
   * `medium` — Default preset for x264.
   * Balances speed and quality effectively.
   */
  | 'medium'

  /**
   * `slow` — Slower encoding for better compression and video quality.
   */
  | 'slow'

  /**
   * `slower` — Even better compression at the cost of more processing time.
   */
  | 'slower'

  /**
   * `veryslow` — Maximizes compression efficiency and visual quality.
   * Suitable for archival or final delivery.
   */
  | 'veryslow'

  /**
   * `placebo` — Insanely slow with minimal improvement over `veryslow`.
   * Generally not recommended due to diminishing returns.
   */
  | 'placebo';


/**
 * Specifies the supported HEVC (H.265) encoder profiles for Intel Quick Sync Video.
 * 
 * This is an alias of `kNVENCEncoderProfileHEVC` to maintain compatibility
 * across encoder configurations while reusing the same profile definitions.
 *
 * @see kNVENCEncoderProfileHEVC
 *
 * @example
 * const profile: kQuickSyncEncoderProfileHEVC = 'main10';
 */
type kQuickSyncEncoderProfileHEVC = kNVENCEncoderProfileHEVC;

/**
 * Specifies the supported H.264 encoder profiles for Intel Quick Sync Video.
 * 
 * This type is an alias of `kNVENCEncoderProfile264`, reusing the same profile definitions 
 * to ensure consistency across encoder implementations.
 *
 * @see kNVENCEncoderProfile264
 *
 * @example
 * const profile: kQuickSyncEncoderProfile264 = 'high';
 */
type kQuickSyncEncoderProfile264 = kNVENCEncoderProfile264;

/**
 * Specifies the supported AV1 encoder profiles for Intel Quick Sync Video.
 *
 * @example
 * const profile: kQuickSyncEncoderProfileAV1 = 'main';
 *
 * @since 0.34.9
 */
type kQuickSyncEncoderProfileAV1 = 'main';




/**
 * Target usage modes for Intel Quick Sync Video encoders.
 * 
 * Target usage defines a trade-off between encoding speed and output quality.
 * Lower TU values result in better quality but slower performance, while higher values favor speed.
 *
 * | Value   | Description                                         |
 * | ------- | --------------------------------------------------- |
 * | `'TU1'` | Slowest encoding, best possible quality.            |
 * | `'TU2'` | Slower encoding with slightly reduced quality.      |
 * | `'TU3'` | Slow encoding with good quality.                    |
 * | `'TU4'` | Balanced setting offering medium quality and speed. |
 * | `'TU5'` | Fast encoding with reduced quality.                 |
 * | `'TU6'` | Faster encoding with further quality tradeoffs.     |
 * | `'TU7'` | Fastest encoding, lowest quality.                   |
 *
 * @example
 * const usage: kQuickSyncTargetUsage = 'TU4'; // Balanced
 */
type kQuickSyncTargetUsage =
  /** `TU1` — Slowest encoding, best possible quality. */
  | 'TU1'
  /** `TU2` — Slower encoding with slightly reduced quality. */
  | 'TU2'
  /** `TU3` — Slow encoding with good quality. */
  | 'TU3'
  /** `TU4` — Balanced setting offering medium quality and speed. */
  | 'TU4'
  /** `TU5` — Fast encoding with reduced quality. */
  | 'TU5'
  /** `TU6` — Faster encoding with further quality tradeoffs. */
  | 'TU6'
  /** `TU7` — Fastest encoding, lowest quality. */
  | 'TU7';


 // Fastest (Best Speed)

/**
 * Defines the supported rate control modes for Intel Quick Sync Video encoders.
 * 
 * Rate control determines how the bitrate is managed during encoding, impacting quality, file size, and performance.
 *
 * | Value   | Description                                                                                           |
 * | ------- | ----------------------------------------------------------------------------------------------------- |
 * | `'CBR'` | Constant Bitrate. Maintains a fixed bitrate for predictable file sizes.                               |
 * | `'CQP'` | Constant Quantization Parameter. Prioritizes consistent quality over bitrate.                         |
 * | `'VBR'` | Variable Bitrate. Adjusts bitrate dynamically for efficient encoding with acceptable quality.         |
 * | `'ICQ'` | Intelligent Constant Quality. Balances quality and bitrate automatically using an internal algorithm. |
 *
 * @example
 * const rateControl: kQuickSyncEncoderRateControl = 'CBR';
 */
type kQuickSyncEncoderRateControl =
  /** `CBR` — Constant Bitrate. Maintains a fixed bitrate for predictable file sizes. */
  | 'CBR'
  /** `CQP` — Constant Quantization Parameter. Prioritizes consistent quality over bitrate. */
  | 'CQP'
  /** `VBR` — Variable Bitrate. Adjusts bitrate dynamically for efficient encoding with acceptable quality. */
  | 'VBR'
  /** `ICQ` — Intelligent Constant Quality. Balances quality and bitrate automatically using an internal algorithm. */
  | 'ICQ';

/**
 * Latency modes for Intel Quick Sync Video encoders.
 *
 * | Value         | Description                             |
 * | ------------- | --------------------------------------- |
 * | `'ultra-low'` | Smallest encoder queue, lowest latency. |
 * | `'low'`       | Reduced encoder queue.                  |
 * | `'normal'`    | Default queue depth, best quality.      |
 *
 * @example
 * const latency: kQuickSyncEncoderLatency = 'normal';
 *
 * @since 0.34.9
 */
type kQuickSyncEncoderLatency =
  /** `ultra-low` — Smallest encoder queue, lowest latency. */
  | 'ultra-low'
  /** `low` — Reduced encoder queue. */
  | 'low'
  /** `normal` — Default queue depth, best quality. */
  | 'normal';

/**
 * Rate control methods for the FFmpeg software AV1 encoders
 * (`'ffmpeg_svt_av1'`, `'ffmpeg_aom_av1'`).
 *
 * | Value   | Description                      |
 * | ------- | -------------------------------- |
 * | `'CBR'` | Constant Bitrate.                |
 * | `'CQP'` | Constant Quantization Parameter. |
 * | `'VBR'` | Variable Bitrate.                |
 *
 * @example
 * const rateControl: kFFmpegAV1EncoderRateControl = 'CQP';
 *
 * @since 0.34.9
 */
type kFFmpegAV1EncoderRateControl =
  /** `CBR` — Constant Bitrate. */
  | 'CBR'
  /** `CQP` — Constant Quantization Parameter. */
  | 'CQP'
  /** `VBR` — Variable Bitrate. */
  | 'VBR';

/**
 * Defines the methods available for splitting video recordings.
 * 
 * Splitting can be useful for managing file sizes, organizing segments, or controlling recording behavior dynamically.
 *
 * | Value      | Description                                                                    |
 * | ---------- | ------------------------------------------------------------------------------ |
 * | `'byTime'` | Automatically splits the recording into segments based on elapsed time.        |
 * | `'bySize'` | Automatically splits the recording once a specific file size limit is reached. |
 * | `'manual'` | Splitting is controlled programmatically or by user input.                     |
 *
 * @example
 * const splitType: VideoRecordingSplitType = 'bySize';
 */
type VideoRecordingSplitType =
  /** `byTime` — Automatically splits the recording into segments based on elapsed time. */
  | 'byTime'
  /** `bySize` — Automatically splits the recording once a specific file size limit is reached. */
  | 'bySize'
  /** `manual` — Splitting is controlled programmatically or by user input. */
  | 'manual';

/**
 * The base configuration for an audio processing filter.
 * 
 * This interface serves as a blueprint for all audio filters within the system,
 * ensuring they have a unique identifier and a flexible container for settings.
 *
 * @example
 * ```typescript
 * const lowPass: AudioFilterBase = {
 * id: 'low-pass-001',
 * parameters: {
 * cutoff: 500,
 * resonance: 1.2
 * }
 * };
 * ```
 */
export interface AudioFilterBase {
  /**
   * A unique identifier for the filter instance.
   */
  id: string;

  /**
   * A collection of key-value pairs representing the filter's configuration.
   * 
   */
  parameters?: Record<string, number | string>;
}

/**
 * A specialized filter for dynamic range compression.
 *
 * @example
 * ```typescript
 * const vocalComp: AudioCompressorFilter = {
 * id: 'compressor_filter',
 * parameters: {
 * ratio: 4,
 * threshold: -20
 * }
 * };
 * ```
 */
export interface AudioCompressorFilter extends AudioFilterBase {
  /**
   * A unique identifier for the filter instance.
   */
  id: 'compressor_filter';

  /**
   * Configuration settings specific to the compressor.
   */
  parameters?: {
    /**
     * The amount of gain reduction applied once the signal exceeds the threshold.
     * Valid range: [1.00, 32.00]
     */
    ratio?: number;

    /**
     * The level (in dB) above which compression begins.
     * Valid range: [-60.0, 0.00]
     */
    threshold?: number;

    /**
     * How quickly (in ms) the compressor reduces the volume.
     * Valid range: [1, 500]
     */
    attack_time?: number;

    /**
     * How quickly (in ms) the compressor returns to normal volume after the signal drops.
     * Valid range: [1, 1000]
     */
    release_time?: number;

    /**
     * The gain (in dB) applied to the signal after compression to compensate for volume loss.
     * Valid range: [-32.00, 32.00]
     */
    output_gain?: number;
  };
}

/**
 * A specialized filter for dynamic range expansion or noise gating.
 *
 * @example
 * ```typescript
 * const noiseGate: AudioExpanderFilter = {
 * id: 'expander_filter',
 * parameters: {
 * presets: 'gate',
 * threshold: -40,
 * detector: 'peak'
 * }
 * };
 * ```
 */
export interface AudioExpanderFilter extends AudioFilterBase {
  /**
   * A unique identifier for the filter instance.
   */
  id: 'expander_filter';

  /**
   * Configuration settings specific to the expander/gate.
   */
  parameters?: {
    /**
     * Pre-defined configuration modes for common expansion tasks.
     */
    presets?: 'expander' | 'gate';

    /**
     * The ratio of expansion. Higher values result in more aggressive reduction 
     * of signals below the threshold.
     * Valid range: [1.00, 20.00]
     */
    ratio?: number;

    /**
     * The level (in dB) below which expansion or gating begins.
     * Valid range: [-60.00, 0.00]
     */
    threshold?: number;

    /**
     * How quickly (in ms) the expander reduces the volume once the signal drops below threshold.
     * Valid range: [1, 100]
     */
    attack_time?: number;

    /**
     * How quickly (in ms) the expander returns to unity gain once the signal rises above threshold.
     * Valid range: [1, 1000]
     */
    release_time?: number;

    /**
     * The gain (in dB) applied to the signal after processing.
     * Valid range: [-32.00, 32.00]
     */
    output_gain?: number;

    /**
     * The method used to calculate the signal level.
     * - `RMS`: Root Mean Square (average power).
     * - `peak`: Highest instantaneous signal level.
     */
    detector?: 'RMS' | 'peak';
  };
}

/**
 * A simple filter used to adjust the volume or amplitude of an audio signal.
 *
 * @example
 * ```typescript
 * const boost: AudioGainFilter = {
 * id: 'gain_filter',
 * parameters: {
 * db: 6.5
 * }
 * };
 * ```
 */
export interface AudioGainFilter extends AudioFilterBase {
  /**
   * A unique identifier for the filter instance.
   */
  id: 'gain_filter';

  /**
   * Configuration settings for gain adjustment.
   */
  parameters?: {
    /**
     * The amount of gain to apply to the signal, measured in decibels (dB).
     * Positive values amplify the signal, while negative values attenuate it.
     * * Valid range: [-30.00, 30.00]
     */
    db?: number;
  };
}

/**
 * A utility filter that flips the phase of the audio signal by 180 degrees.
 *
 * @example
 * ```typescript
 * const phaseFlip: AudioInvertPolarityFilter = {
 * id: 'invert_polarity_filter',
 * parameters: {}
 * };
 * ```
 */
export interface AudioInvertPolarityFilter extends AudioFilterBase {
  /**
   * A unique identifier for the filter instance.
   */
  id: 'invert_polarity_filter';

  /**
   * This filter does not currently support any adjustable parameters.
   */
  parameters?: {};
}

/**
 * A specialized dynamics processor used to prevent an audio signal from exceeding a specific decibel level.
 *
 * @example
 * ```typescript
 * const masterLimiter: AudioLimiterFilter = {
 * id: 'limiter_filter',
 * parameters: {
 * threshold: -0.3,
 * release_time: 100
 * }
 * };
 * ```
 */
export interface AudioLimiterFilter extends AudioFilterBase {
  /**
   * A unique identifier for the filter instance.
   */
  id: 'limiter_filter';

  /**
   * Configuration settings for the limiter.
   */
  parameters?: {
    /**
     * The maximum peak level (in dB) the signal is allowed to reach. 
     * Signals exceeding this level are strictly attenuated.
     * * Valid range: [-60.00, 0.00]
     */
    threshold?: number;

    /**
     * The time (in ms) it takes for the gain to return to unity after the 
     * signal falls below the threshold.
     * * Valid range: [1, 1000]
     */
    release_time?: number;
  };
}

/**
 * A noise gate filter used to attenuate signals that fall below a certain threshold.
 * It is primarily used to remove background noise during silent passages.
 *
 * @example
 * ```typescript
 * const gate: AudioNoiseGateFilter = {
 * id: 'noise_gate_filter',
 * parameters: {
 * open_threshold: -40,
 * close_threshold: -45,
 * hold_time: 200
 * }
 * };
 * ```
 */
export interface AudioNoiseGateFilter extends AudioFilterBase {
  /**
   * A unique identifier for the filter instance.
   */
  id: 'noise_gate_filter';

  /**
   * Configuration settings for the noise gate.
   */
  parameters?: {
    /**
     * The level (in dB) at which the gate closes, silencing the signal.
     * Valid range: [-96.00, 0.00]
     */
    close_threshold?: number;

    /**
     * The level (in dB) at which the gate opens, allowing the signal to pass.
     * Valid range: [-96.00, 0.00]
     */
    open_threshold?: number;

    /**
     * The time (in ms) it takes for the gate to fully open once the signal
     * exceeds the open threshold.
     * Valid range: [0, 10000]
     */
    attack_time?: number;

    /**
     * The duration (in ms) the gate remains fully open after the signal
     * drops below the close threshold before the release phase begins.
     * Valid range: [0, 10000]
     */
    hold_time?: number;

    /**
     * The time (in ms) it takes for the gate to fully close after the hold period.
     * Valid range: [0, 10000]
     */
    release_time?: number;
  };
}

/**
 * An advanced noise suppression filter utilizing machine learning or digital signal processing algorithms.
 *
 * @example
 * ```typescript
 * const aiDenoise: AudioNoiseSuppressFilterV2 = {
 * id: 'noise_suppress_filter_v2',
 * parameters: {
 * method: 'rnnoise'
 * }
 * };
 * ```
 */
export interface AudioNoiseSuppressFilterV2 extends AudioFilterBase {
  /**
   * A unique identifier for the filter instance.
   */
  id: 'noise_suppress_filter_v2';

  /**
   * Configuration settings for the noise suppression algorithm.
   */
  parameters?: {
    /**
     * The suppression algorithm to be used.
     * - `rnnoise`: A recurrent neural network-based noise suppression (ideal for voice).
     * - `speex`: A traditional DSP-based noise suppression.
     */
    method?: 'rnnoise' | 'speex';

    /**
     * The level of noise reduction to apply in decibels (dB).
     * 
     * Valid range: [-60.00, 0.00]
     */
    suppress_level?: number;
  };
}

/**
 * A union type representing all available audio filters.
 * 
 * This type uses the `id` property as a type discriminator. When used in a switch 
 * statement or conditional, TypeScript will narrow the `parameters` to the 
 * specific interface associated with that ID.
 * 
 * For more information about the filter types, see [OBS Audio Filters](https://obsproject.com/kb/filters-guide#:~:text=the%20Source%20image-,Audio/Video%20Filters,-Compressor).
 *  @example
 * ```typescript
 * function applyFilter(filter: AudioFilter) {
 * if (filter.id === 'gain_filter') {
 * // TypeScript knows filter.parameters.db exists here
 * console.log(filter.parameters?.db);
 * }
 * }
 * ```
 */
export type AudioFilter =
  | AudioCompressorFilter
  | AudioExpanderFilter
  | AudioGainFilter
  | AudioInvertPolarityFilter
  | AudioLimiterFilter
  | AudioNoiseGateFilter
  | AudioNoiseSuppressFilterV2;

/**
 * Configuration options for video recording settings.
 *
 * These settings define the input and output resolution, frame rate,
 * and color encoding preferences used during video capture.
 *
 * @see kVideoColorFormat
 * @see kVideoColorRange
 * @see kVideoColorSpec
 */
interface VideoSettings {
  /**
   * Base width resolution of the captured video in pixels.
   * 
   * Used as the reference resolution for scaling output.
   * 
   * @default Half HD (based on main monitor aspect ratio)
   */
  baseWidth: number;

  /**
   * Base height resolution of the captured video in pixels.
   * 
   * Used as the reference resolution for scaling output.
   * 
   * @default Half HD (based on main monitor aspect ratio)
   */
  baseHeight: number;

  /**
   * Video frame rate in frames per second (FPS).
   * 
   * @default 30
   */
  fps?: number;

  /**
   * Output width resolution of the recorded video.
   * 
   * If omitted, it defaults to the value of `baseWidth`.
   */
  outputWidth?: number;

  /**
   * Output height resolution of the recorded video.
   * 
   * If omitted, it defaults to the value of `baseHeight`.
   */
  outputHeight?: number;

  /**
   * Color format used for video encoding.
   * 
   * Determines how pixel color data is structured.
   * 
   * @default 'NV12'
   */
  colorFormat?: kVideoColorFormat;

  /**
   * Defines the color range for video encoding.
   * 
   * Affects the range of brightness and color values.
   *
   * @default 'Partial'
   */
  colorRange?: kVideoColorRange;

  /**
   * Defines the color specification standard for the video.
   * 
   * Affects tone mapping and interpretation of colors.
   *
   * @default '709'
   */
  colorSpec?: kVideoColorSpec;

  /**
   * SDR white level, defined in nits.
   * 
   * Affects tone mapping for SDR displays.
   * 
   * @default 300
   */
  sdrWhite?: number;

  /**
   * HDR peak brightness, defined in nits.
   * 
   * Used for tone mapping and color accuracy in HDR content.
   * 
   * @default 1000
   */
  hdrPeak?: number;
}

/**
 * Configuration options for an audio input/output device used during recording or streaming.
 *
 * These settings control audio volume, channel configuration, balance, track routing, and timing behavior.
 *
 * @see AudioTracks
 */
interface AudioDeviceSettings {
  /**
   * Volume level of the audio device.
   * 
   * Accepts values from `0.0` (muted) to `20.0`. 
   * 
   * @default 1.0 (100%)
   */
  volume?: number;

  /**
   * Forces the audio signal to mono.
   * 
   * When enabled, both left and right channels are mixed into a single channel.
   * 
   * @default false
   */
  mono?: boolean;

  /**
   * Stereo balance between left and right channels.
   * 
   * Accepts values from `0.0` (left only) to `1.0` (right only).
   * 
   * @default 0.5 (centered)
   */
  balance?: number;

  /**
   * Audio track routing for the device.
   * 
   * Specifies which audio tracks this device should be recorded into.
   * 
   * @default All tracks
   */
  tracks?: AudioTracks;

  /**
   * Enables synchronization based on the device's internal timing.
   * 
   * When enabled, audio timing will be based on the hardware device's clock.
   * 
   * @default false
   */
  use_device_timing?: boolean;

  /**
   * List of audio filters to apply to the device's audio signal.
   * 
   * Each filter can modify the audio in various ways, 
   * such as compression, gain adjustment, noise suppression, etc.
   */
  filters?: AudioFilter[];
}



/**
 * Extended audio device configuration that includes identifying information.
 *
 * This interface inherits volume, balance, mono, and track settings from {@link AudioDeviceSettings},
 * and augments it with device identification details such as type, ID, and name.
 *
 * @see AudioDeviceSettings
 * @see AudioDeviceType
 */
interface AudioDeviceSettingsInfo extends AudioDeviceSettings {
  /**
   * Specifies whether the device is an `input` or `output` device.
   */
  readonly type: AudioDeviceType;

  /**
   * Unique identifier of the audio device.
   */
  readonly id: string;

  /**
   * Friendly device name or process name for application-based capture.
   */
  readonly name: string;
}

/**
 * Describes the settings used to update a specific audio device.
 * 
 * Inherits volume, balance, mono, and track options from {@link AudioDeviceSettings},
 * and includes a unique `name` to identify the device or application.
 *
 * @see AudioDeviceSettings
 */
export interface AudioDeviceSettingsUpdateInfo extends AudioDeviceSettings {
  /**
   * Audio device's unique name or the process name (for application-based capture).
   */
  readonly name: string;
}

/**
 * Audio device settings specific to application-based output devices.
 *
 * Extends {@link AudioDeviceSettingsInfo} with a fixed `type` of `'output'`, 
 * representing audio routing for individual applications.
 *
 * Used when configuring output audio for apps rather than hardware devices.
 *
 * @see AudioDeviceSettingsInfo
 */
interface ApplicationAudioDeviceSettingsInfo extends AudioDeviceSettingsInfo {
  /**
   * Device type is fixed as `'output'` for application audio routing.
   */
  readonly type: 'output';
}

/**
 * Configuration options for default audio device behavior.
 *
 * This interface allows specifying how default input and output audio sources 
 * should be routed to audio tracks during recording or streaming.
 */
interface DefaultAudioDeviceParams {
  /**
   * Enables automatic separation of input and output audio into dedicated tracks.
   *
   * When enabled, the default input and output audio sources will be recorded 
   * on separate tracks (tracks 2 and 3), while track 1 will contain a mixed version of both.
   *
   * @default false
   */
  separateAudioTracks?: boolean;
}

/**
 * Parameters for selecting and configuring a specific audio device.
 *
 * Extends {@link DefaultAudioDeviceParams} to optionally control audio track separation
 * and includes identifying information such as device ID and name.
 *
 * This interface is typically used to explicitly define which audio device should be used
 * for input or output in a recording or streaming session.
 *
 * @see DefaultAudioDeviceParams
 */
interface AudioDeviceParams extends DefaultAudioDeviceParams {
  /**
   * The unique identifier of the audio device.
   */
  id: string;

  /**
   * A unique name used to identify the audio device.
   */
  name: string;
}

/**
 * Parameters used to configure audio capture from a specific application.
 *
 * Extends {@link DefaultAudioDeviceParams} to allow optional audio track separation,
 * and specifies the process name of the target application whose audio should be captured.
 *
 * This interface is typically used for capturing output audio from a specific executable,
 * such as `Discord.exe` or `minecraft.exe`.
 *
 * @see DefaultAudioDeviceParams
 */
interface ApplicationAudioCaptureParams extends DefaultAudioDeviceParams {
  /**
   * Name of the application's process to capture audio from.
   *
   * Example values: `'Discord.exe'`, `'minecraft.exe'`.
   */
  processName: string;
}

/**
 * General configuration for audio recording and playback behavior.
 *
 * Defines global audio settings such as sample rate, speaker layout, and system-level audio features.
 * These settings help tailor the audio experience for performance, quality, and platform-specific compatibility.
 */
interface AudioGeneralSettings {
  /**
   * The audio sampling rate to be used.
   * 
   * Supported values are `48000` and `44100`.
   * 
   * @default 48000
   */
  sampleRate?: kSampleRate48kHz | kSampleRate441kHz;

  /**
   * Speaker output layout configuration.
   * 
   * Determines the audio channel distribution (e.g., Stereo, 5.1, Mono).
   * 
   * @default 'SPEAKERS_STEREO'
   */
  speakerLayer?: kSpeakerLayout;

  /**
   * Disables Windows' automatic audio ducking behavior.
   * 
   * This is a Windows-only setting. When enabled, the system will not reduce the volume of other apps
   * during voice communications or high-priority sounds.
   * 
   * @default true
   */
  disableAudioDucking?: boolean;

  /**
   * Enables or disables low-latency audio buffering.
   * 
   * When enabled, this reduces audio delay but may increase CPU usage.
   */
  lowLatencyAudioBuffering?: boolean;
}
/**
 * Defines the alignment options specifying a position by using [Vertical][Horizontal]
 * (e.g., 'TopLeft', 'Center', 'BottomRight'). Typically used for positioning
 * UI elements, popovers, or text blocks.
 */
export declare type AlignmentOptions =
  | 'TopLeft'
  | 'TopCenter'
  | 'TopRight'
  | 'CenterLeft'
  | 'Center'
  | 'CenterRight'
  | 'BottomLeft'  
  | 'BottomCenter'
  | 'BottomRight';

/**
 * Defines the type of bounding or scaling applied to an element's dimensions
 * within a container.
 *
 * Typically used to control how content (like an image or video)
 * is resized to fit or fill a specific area.
 */
export declare type BoundsType =
  | 'None'
  | 'Stretch'
  | 'ScaleInner'
  | 'ScaleOuter'
  | 'ScaleToWidth'
  | 'ScaleToHeight'
  | 'MaxOnly';

/**
 * Options for transforming and positioning a source element (e.g. an image or video) within an output container or scene.
 * 
 * Typically used to control how content is translated, scaled, rotated, aligned,
 * and cropped within a visual presentation area.
 */
export interface SourceTransformOptions {
  /**
   * Position X in pixels. Default is 0.
   */
  positionX?: number;

  /**
   * Position Y in pixels. Default is 0.
   */
  positionY?: number;

  /**
   * Rotation in degrees (-360.0 to 360.0). Default is 0.
   */
  rotation?: number;

  /**
   * Size Width in pixels.
   */
  sizeWidth?: number;

  /**
   * Size Height in pixels.
   */
  sizeHeight?: number;

  /**
   * Alignment of the source within the output.
   * The alignment is relative to the top-left corner of the output.
   *
   * Default is TopLeft.
   */
  alignment?: AlignmentOptions;

  /**
   * Defines a bounding box for the source within the output.
   *
   * Changing the bounds type or alignment only has an effect
   * if a bounds width or height is specified.
   *
   * Type of bounds to apply.
   * Default is None.
   */
  boundsType?: BoundsType;

  /**
   * Alignment of the source within the bounding box.
   * 
   * Relevant only when bounds width or height are defined.
   * Default is Center.
   */
  boundsAlignment?: AlignmentOptions;

  /**
   * Bounding box width in pixels.
   */
  boundsWidth?: number;

  /**
   * Bounding box height in pixels.
   */
  boundsHeight?: number;

  /**
   * Crop to bounds. Default is False.
   */
  cropToBounds?: boolean;

  /**
   * Crop options in pixels. Default is no crop.
   */
  cropLeft?: number;
  cropRight?: number;
  cropTop?: number;
  cropBottom?: number;
}

/**
 * Defines a complete transformation operation to be applied to a specific source element.
 *
 * Typically used on a target source by its name with the full set of
 * transformation and positioning properties it should adopt.
 */
export interface SourceTransform {
  /**
   * Source name to update.
   */
  readonly sourceName: string;

  readonly transform: SourceTransformOptions;
}

/**
 * Configuration settings for how a capture source is rendered in the output video.
 *
 * These settings control layout behavior such as stretching and centering the captured
 * content relative to the output resolution.
 */
interface CaptureSourceSettings {
  /**
   * Unique Source name (for easier identification).
   */
  name?: string;

  /**
   * Whether the capture source should be centered and stretched to fit the output video size.
   *
   * When set to `true`, the source will automatically scale and center itself to match
   * the output resolution, even if it requires stretching.
   *
   * @default true (if transform is not provided).
   */
  stretchToOutputSize?: boolean;

  /**
   * Transform options for the source.
   */
  transform?: SourceTransformOptions;
}

/**
 * Settings specific to capturing a monitor display as a video source.
 *
 * Extends {@link CaptureSourceSettings} to include monitor-specific options such as display ID,
 * capture method, cursor visibility, and optional SDR enforcement.
 *
 * These settings define how the monitor content should be captured and rendered in the final output.
 *
 * @see CaptureSourceSettings
 */
interface MonitorCaptureSourceSettings extends CaptureSourceSettings {
  /**
   * The identifier of the monitor to capture.
   *
   * This should match a valid monitor ID retrieved from system monitor info.
   */
  monitorId: string;

  /**
   * The method or API used to capture the monitor content.
   *
   * Options include `'Auto'`, `'DXGI'`, `'BitBlt'`, and `'WGC'`.
   * 
   * @default 'Auto'
   */
  type?: DisplayCaptureType;

  /**
   * Whether to include the mouse cursor in the captured video.
   *
   * @default true
   */
  captureCursor?: boolean;

  /**
   * Forces capture to standard dynamic range (SDR), disabling HDR tone mapping.
   */
  forceSDR?: boolean;
}

/**
 * Settings for capturing a game window or process as a video source.
 *
 * Extends {@link CaptureSourceSettings} with game-specific capture options including cursor visibility,
 * framerate limits, overlay support, and advanced rendering options such as transparency and HDR.
 *
 * @see CaptureSourceSettings
 */
interface GameCaptureSourceSettings extends CaptureSourceSettings {
  /**
   * The game process to capture.
   * 
   * Can be specified as either a process name (e.g., `'Game.exe'`) or a numeric process ID.
   */
  gameProcess: string | number;

  /**
   * Enables compatibility mode for systems using SLI (Scalable Link Interface).
   * 
   * When enabled, uses shared memory for a slower but more stable capture.
   */
  sliCompatibility?: boolean;

  /**
   * Whether to include the mouse cursor in the game capture.
   *
   * @default true
   */
  captureCursor?: boolean;

  /**
   * Enables transparency support in the captured content.
   * 
   * Useful for capturing games with transparent or alpha-blended visuals.
   */
  allowTransparency?: boolean;

  /**
   * If enabled, assumes alpha values are premultiplied into the RGB channels.
   * 
   * Recommended when using transparent capture for proper blending.
   */
  premultipliedAlpha?: boolean;

  /**
   * If `true`, attempts to capture overlays rendered by third-party applications (e.g., Discord, Steam).
   */
  captureOverlays?: boolean;

  /**
   * If `true`, limits the capture frame rate to reduce system load.
   */
  limitFramerate?: boolean;

  /**
   * Enables Rec.2100 PQ color space (`rgb10a2`) instead of sRGB for HDR-capable games.
   *
   * Useful for accurate color representation in high dynamic range rendering.
   */
  rgb10a2Space?: boolean;
}

/**
 * Settings for capturing a specific window as a video source.
 *
 * Extends {@link CaptureSourceSettings} with window-specific capture options, including capture method,
 * process identification, cursor visibility, and display compatibility.
 *
 * @see CaptureSourceSettings
 */
interface WindowCaptureSourceSettings extends CaptureSourceSettings {
  /**
   * The name of the executable associated with the window to capture.
   *
   * This is typically the process name (e.g., `"notepad.exe"` or `"chrome.exe"`).
   *
   * Mandatory field when using Window Capture source.
   * Optional when using Browser Window source.
   */
  executable?: string;

  /**
   * The window title, if multiple windows of the same executable exist.
   */
  windowTitle?: string;

  /**
   * The capture method used to record the window.
   *
   * Options depend on system capabilities and may include `'Auto'`, `'BitBlt'`, or `'WGC'` (Windows Graphics Capture).
   *
   * @default 'Auto'
   */
  type?: WindowCaptureType;

  /**
   * Whether to include the mouse cursor in the window capture.
   *
   * @default true
   */
  captureCursor?: boolean;

  /**
   * If `true`, forces capture to standard dynamic range (SDR),
   * disabling high dynamic range output if the window supports it.
   */
  forceSDR?: boolean;

  /**
   * If `true`, captures only the client area of the window (excluding borders and title bar).
   *
   * @default true
   */
  clientArea?: boolean;

  /**
   * Enables BitBlt compatibility mode for multi-GPU (multi-adapter) setups.
   *
   * May improve stability when using traditional window capture on systems with more than one GPU.
   */
  compatibility?: boolean;

  /**
   * If `true`, captures the overlay when recording an OOPO-injected game window.
   */
  captureOOPO?: boolean;
}

/**
 * Settings for capturing a static image as a source.
 * 
 * Extends {@link CaptureSourceSettings} with image-specific options such as file path.
 * 
 * @see CaptureSourceSettings
 */
export interface ImageCaptureSourceSettings extends CaptureSourceSettings {
  /**
   * Image file path.
   */
  path: string;
}

/**
 * Settings for capturing a solid color as a source.
 * 
 * Extends {@link CaptureSourceSettings} with color-specific options such as color value, width, and height.
 * 
 * @see CaptureSourceSettings
 */
export interface ColorCaptureSourceSettings extends CaptureSourceSettings {
  /**
   * Color in #RRGGBBAA format. (red green blue alpha)
   */
  color: string;

  /**
   * Width in pixels
   */
  width: number;

  /**
   * Height in pixels
   */
  height: number;
}

/**
 * Information about a generic capture source configuration, used for identifying and configuring
 * a video capture input such as a display, game, or application window.
 */
interface CaptureSource {
  /**
   * The type of capture source.
   *
   * Indicates the origin of the capture, such as `'Display'`, `'Game'`, or `'Window'`.
   */
  readonly type: CaptureSourceType;

  /**
   * The configuration properties specific to the capture source.
   *
   * This may include source-specific settings such as resolution, cursor visibility,
   * capture method, and more, depending on the selected source type.
   */
  readonly properties: any;

  /**
   * Optional name for the capture source.
   *
   * Can be used later for setting transform properties.
   */
  readonly name?: string;
}

/**
 * Information about a game-specific capture source configuration.
 *
 * Extends the base {@link CaptureSource} with a fixed type of `'Game'`
 * and specialized properties for capturing game windows or processes.
 */
interface GameCaptureSource extends CaptureSource {
  /**
   * The capture source type.
   *
   * Always set to `'Game'` for this interface.
   */
  readonly type: 'Game';

  /**
   * Settings and options specific to capturing a game.
   *
   * Includes options like process identification, capture transparency,
   * overlay capture, framerate limits, and more.
   *
   * @see GameCaptureSourceSettings
   */
  readonly properties: GameCaptureSourceSettings;
}

/**
 * Information about a display (monitor) capture source configuration.
 *
 * Extends the base {@link CaptureSource} with a fixed type of `'Display'`
 * and detailed settings for capturing a specific monitor.
 */
interface MonitorCaptureSource extends CaptureSource {
  /**
   * The capture source type.
   *
   * Always set to `'Display'` for this interface.
   */
  readonly type: 'Display';

  /**
   * Settings and options specific to capturing a display monitor.
   *
   * Includes options such as monitor ID, capture method (e.g., DXGI, BitBlt),
   * cursor capture, SDR forcing, and more.
   *
   * @see MonitorCaptureSourceSettings
   */
  readonly properties: MonitorCaptureSourceSettings;
}

/**
 * Window-based capture source configuration.
 *
 * Extends {@link CaptureSource} with the `'Window'` type and
 * configuration options for capturing a specific application window.
 */
interface WindowCaptureSource extends CaptureSource {
  /**
   * The capture source type.
   *
   * Always set to `'Window'` for this interface.
   */
  readonly type: 'Window';

  /**
   * Configuration settings for window capture.
   *
   * Includes executable name, capture method (e.g., WGC or BitBlt),
   * cursor capture, SDR mode, and compatibility options.
   *
   * @see WindowCaptureSourceSettings
   */
  readonly properties: WindowCaptureSourceSettings;
}

/**
 * Image-based capture source configuration.
 * 
 * Extends {@link CaptureSource} with the `'Image'` type and
 * configuration options for capturing a static image file.
 */
export interface ImageCaptureSource extends CaptureSource {
  /**
   * The capture source type.
   * 
   * Always set to `'Image'` for this interface.
   */
  readonly type: 'Image';

  /**
   * Configuration settings for image capture.
   * 
   * Includes file path.
   * 
   * @see ImageCaptureSourceSettings
   */
  readonly properties: ImageCaptureSourceSettings;
}

/**
 * Color-based capture source configuration.
 * 
 * Extends {@link CaptureSource} with the `'Color'` type and
 * configuration options for capturing a solid color.
 */
export interface ColorCaptureSource extends CaptureSource {
  /**
   * The capture source type.
   * 
   * Always set to `'Color'` for this interface.
   */
  readonly type: 'Color';

  /**
   * Configuration settings for color capture.
   * 
   * Includes color value, width, and height.
   * 
   * @see ColorCaptureSourceSettings
   */
  readonly properties: ColorCaptureSourceSettings;
}


/**
 * Configuration for all audio-related settings.
 *
 * Extends {@link AudioGeneralSettings} and includes detailed configurations
 * for input devices, output devices, and per-application audio sources.
 */
interface AudioSettings extends AudioGeneralSettings {
  /**
   * List of input audio devices with their settings.
   *
   * Each device includes volume, balance, track routing, and more.
   */
  inputs: AudioDeviceSettingsInfo[];

  /**
   * List of output audio devices with their settings.
   *
   * Covers system speakers or other output channels.
   */
  outputs: AudioDeviceSettingsInfo[];

  /**
   * List of audio capture settings for specific applications.
   *
   * Each entry defines audio configuration for a single app.
   */
  applications: ApplicationAudioDeviceSettingsInfo[];
}

/**
 * Base configuration for video encoder settings.
 *
 * Defines shared properties used across multiple encoder types.
 */
interface VideoEncoderSettingsBase {
  /**
   * The selected video encoder type.
   * 
   * @see {@link kSupportedEncodersTypes}
   */
  type: kSupportedEncodersTypes;

  /**
   * Target encoding bitrate in kilobits per second (kbps).
   *
   * @default 8000
   */
  bitrate?: number;

  /**
   * Keyframe interval, in seconds.
   *
   * Defines how frequently a keyframe (I-frame) is inserted into the video stream.
   * 
   * - `0` — Automatically selected by the encoder.
   * - Recommended values: `2` for high quality/editability, `4` for reduced file size.
   * - `1` — Suitable for short replays or splitting, but more CPU/GPU intensive.
   *
   * Balances quality, file size, and streaming performance.
   *
   * Range: `0`–`10` for NVENC, AMF and the FFmpeg AV1 encoders; `0`–`20` for
   * QuickSync and x264.
   */
  keyint_sec?: number;

  /**
   * Maximum bitrate in kilobits per second (kbps).
   *
   * Caps the bitrate for encoders using variable bitrate modes. Read only by
   * NVENC (`'VBR'` and `'CQVBR'`) and QuickSync (`'VBR'`); AMF, x264 and the
   * FFmpeg AV1 encoders ignore it.
   */
  max_bitrate?: number;
}

/**
 * NVENC encoder settings.
 *
 * Configuration specific to NVIDIA's NVENC hardware video encoder.
 * Extends base video encoding options.
 */
interface EncoderSettingsNVENC extends VideoEncoderSettingsBase {
  /**
   * Rate control method used by the encoder.
   *
   * Controls how bitrate is allocated during encoding.
   * 
   * @default 'CBR'
   * 
   * @see {@link kNVENCEncoderRateControl}
   */
  rate_control?: kNVENCEncoderRateControl;

  /**
   * Constant Quantization Parameter (CQP) level.
   *
   * Sets a fixed quality level for the entire stream. Only applies when
   * {@link rate_control} is `'CQP'`.
   *
   * Range: `1`–`51` (`1`–`63` for AV1).
   *
   * @default 20
   */
  cqp?: number;

  /**
   * Target quality level for constant-quality VBR.
   *
   * Lower values yield higher quality. Only applies when
   * {@link rate_control} is `'CQVBR'`, which uses {@link max_bitrate} as its
   * cap.
   *
   * Range: `1`–`51` (`1`–`63` for AV1).
   *
   * @default 20
   * @since 0.34.9
   */
  target_quality?: number;

  /**
   * Encoding quality preset.
   *
   * Affects encoding speed vs. output quality.
   * 
   * - `'p1'` — Fastest (Lowest Quality)
   * - `'p2'` — Faster (Lower Quality)
   * - `'p3'` — Fast (Low Quality)
   * - `'p4'` — Medium (Medium Quality)
   * - `'p5'` — Slow (Good Quality) _(Default)_
   * - `'p6'` — Slower (Better Quality)
   * - `'p7'` — Slowest (Best Quality)
   *
   * @default 'p5'
   */
  preset?: 'p1' | 'p2' | 'p3' | 'p4' | 'p5' | 'p6' | 'p7';

  /**
   * Multipass encoding strategy.
   *
   * - `'qres'` — Two Passes (Quarter Resolution)
   * - `'disabled'` — Single Pass
   * - `'fullres'` — Two Passes (Full Resolution)
   * 
   * @default 'qres'
   * 
   * @see {@link kNVENCEncoderMultipass}
   */
  multipass?: kNVENCEncoderMultipass;

  /**
   * Tuning mode for encoding optimization.
   *
   * Common values:
   * - `'uhq'` — Ultra High Quality (Turing or later GPUs)
   * - `'hq'` — High Quality _(Default)_
   * - `'ll'` — Low Latency
   * - `'ull'` — Ultra Low Latency
   *
   * @default 'hq'
   *
   * @see {@link kNVENCEncoderTuning}
   */
  tune?: kNVENCEncoderTuning;

  /**
   * Split-frame encoding across the GPU's NVENC engines (HEVC and AV1 only,
   * GPUs with more than one engine). Raw NVENC modes:
   * - `0` — Auto _(Default)_
   * - `1` — Auto, forced
   * - `2` — Two-way, forced
   * - `3` — Three-way, forced (GPUs with 3+ engines)
   * - `4` — Four-way, forced (GPUs with 4+ engines)
   * - `15` — Disabled
   *
   * Helps 4K / high frame rate encodes on large GPUs; ignored for H.264.
   *
   * @default 0
   * @since 0.34.0
   */
  split_encode?: 0 | 1 | 2 | 3 | 4 | 15;

  /**
   * Enables adaptive quantization (psycho-visual tuning).
   *
   * Improves perceived visual quality by spending bits where they are most
   * visible.
   *
   * @default true
   * @since 0.34.9
   */
  adaptive_quantization?: boolean;

  /**
   * @deprecated Use {@link adaptive_quantization} instead. The `obs_nvenc_*`
   * encoders do not read this value.
   */
  psycho_aq?: boolean;

  /**
   * Maximum number of B-frames to use.
   *
   * Controls the number of bidirectional frames between I/P frames.
   * Range: `0` to what the GPU supports.
   *
   * @default 2 (`0` on GPUs without B-frame support)
   */
  bf?: number;

  /**
   * Use B-frames as reference frames.
   *
   * - `0` — Disabled _(Default)_
   * - `1` — Each B-frame
   * - `2` — The middle B-frame only
   *
   * Offered by OBS for HEVC and AV1, on GPUs that support the mode.
   *
   * @default 0
   * @since 0.34.9
   */
  bframe_ref_mode?: 0 | 1 | 2;

  /**
   * Enables dynamic B-frames (lookahead).
   *
   * If `true`, the encoder dynamically determines the number of B-frames up to `bf`.
   * Improves quality but increases GPU usage.
   *
   * @default true (on GPUs that support it)
   */
  lookahead?: boolean;

  /**
   * Index of the NVIDIA GPU used for encoding; `-1` lets NVENC pick.
   *
   * Only matters when more than one NVIDIA GPU is installed.
   *
   * @default -1
   * @since 0.34.9
   */
  device?: number;

  /**
   * @deprecated Use {@link device} instead. The `obs_nvenc_*` encoders do not
   * read this value.
   */
  gpu?: number;

  /**
   * Custom NVENC options, space-separated `name=value` pairs of NVENC
   * configuration fields.
   *
   * @example
   * `"lookaheadDepth=16 level=5.2"`
   *
   * @since 0.34.9
   */
  opts?: string;

  /**
   * Encoding profile.
   *
   * Defines the encoding features and compatibility level.
   *
   * Common options include:
   * - `'baseline'`
   * - `'main'`
   * - `'high'`
   *
   * @default 'high' for H.264, 'main' for HEVC and AV1
   */
  profile?: kNVENCEncoderProfile | string;
}

/**
 * NVENC H.264 encoder settings.
 *
 * Extends `EncoderSettingsNVENC` with options specific to the H.264 codec.
 */
interface EncoderSettingsNVENC264 extends EncoderSettingsNVENC {
  /**
   * H.264 encoding profile.
   *
   * Defines the H.264 feature set and compatibility level.
   * 
   * Common options include:
   * - `'baseline'` — Provides basic compression features. Useful for real-time or low-complexity encoding.
   * - `'main'` — Adds support for interlaced video and enhanced compression.
   * - `'high'` — Offers the best quality and compression efficiency. _(Default)_
   *
   * @default 'high'
   * 
   * @see {@link kNVENCEncoderProfile264}
   */
  profile?: kNVENCEncoderProfile264;
}

/**
 * NVENC HEVC (H.265) encoder settings.
 *
 * Extends `EncoderSettingsNVENC` with options specific to the HEVC codec.
 * 
 * @see {@link EncoderSettingsNVENC}
 */
interface EncoderSettingsNVENCHEVC extends EncoderSettingsNVENC {
  /**
   * HEVC encoding profile.
   *
   * Determines the compression tools and compatibility for H.265 encoding.
   *
   * Options include:
   * - `'main'` — Standard profile for HEVC encoding.
   * - `'main10'` — Enables 10-bit encoding for higher color depth.
   *
   * @default 'main'
   * 
   * @see {@link kNVENCEncoderProfileHEVC}
   */
  profile?: kNVENCEncoderProfileHEVC;
}

/**
 * NVENC AV1 encoder settings.
 *
 * Extends `EncoderSettingsNVENC` with options specific to the AV1 codec.
 *
 * @see {@link EncoderSettingsNVENC}
 * @since 0.34.9
 */
interface EncoderSettingsNVENCAV1 extends EncoderSettingsNVENC {
  /**
   * AV1 encoding profile.
   *
   * @default 'main'
   *
   * @see {@link kNVENCEncoderProfile}
   */
  profile?: kNVENCEncoderProfile;
}

/**
 * AMD AMF encoder settings.
 *
 * Defines configuration options for video encoding using AMD's Advanced Media Framework (AMF).
 * Extend this interface when targeting AMD hardware encoders via FFmpeg or native APIs.
 *
 * @see VideoEncoderSettingsBase
 */
interface EncoderSettingsAMF extends VideoEncoderSettingsBase {
  /**
   * Specifies the rate control method used by the encoder.
   *
   * Options include:
   * - `'CBR'` — Constant Bitrate
   * - `'CQP'` — Constant Quantization Parameter
   * - `'VBR'` — Variable Bitrate
   * - `'VBR_LAT'` — Latency-aware VBR
   * - `'QVBR'` — Quality Variable Bitrate
   * - `'HQVBR'` — High Quality VBR
   * - `'HQCBR'` — High Quality Constant Bitrate
   *
   * @default 'CBR'
   * 
   * @see {@link kAMDEncoderRateControl}
   */
  rate_control?: kAMDEncoderRateControl;

  /**
   * Pass custom options directly to the AMF encoder or FFmpeg.
   *
   * This allows advanced tuning or enabling experimental features.
   * Example: `"level=5.2 profile=main"`
   *
   * Refer to AMD AMF documentation for supported flags.
   */
  ffmpeg_opts?: string;

  /**
   * Constant Quantization Parameter (CQP) level.
   *
   * Determines the quality level for quantizer-based rate control. Only applies
   * when {@link rate_control} is `'CQP'` or `'QVBR'`.
   *
   * Range: `0`–`51` (`0`–`63` for AV1).
   *
   * @default 20
   */
  cqp?: number;

  /**
   * @deprecated Use {@link cqp} instead. Retained for backward compatibility;
   * this value is ignored by the encoder.
   */
  cpq?: number;

  /**
   * Maximum number of B-frames allowed in the video stream.
   *
   * B-frames improve compression efficiency but may add encoding latency.
   *
   * Applies to H.264 and AV1; ignored for HEVC. AV1 B-frames need a GPU that
   * supports them, such as the Radeon RX 9000 series; on other GPUs the
   * encoder logs a warning and encodes without B-frames.
   *
   * Since 0.34.0 the H.264 default is `2`, and `0` above 1080p or above
   * 60 fps (it was `3`).
   *
   * @default 2
   */
  bf?: number;

  /**
   * Enables AMF Pre-Analysis (content analysis before encoding), which can
   * improve quality at the cost of some GPU time. With AV1 and B-frames it
   * also enables adaptive mini-GOP.
   *
   * @default false
   * @since 0.34.0
   */
  pre_analysis?: boolean;
}


/**
 * Configuration settings specific to AMD AV1 video encoding.
 *
 * Extends {@link EncoderSettingsAMF} with AV1-specific options for controlling
 * encoding quality and performance.
 *
 * @see kAMDEncoderProfileAV1
 * @see kAMDEncoderPresetAV1
 */
interface EncoderSettingsAMFAV1 extends EncoderSettingsAMF {
  /**
   * The AV1 encoding profile to use.
   * Determines the feature set and compatibility level of the encoded output.
   *
   * @default 'main'
   * @see kAMDEncoderProfileAV1
   */
  profile?: kAMDEncoderProfileAV1;

  /**
   * Controls the encoding preset, balancing speed and quality.
   *
   * @default 'highQuality' ('balanced' above 1080p or above 60 fps)
   * @see kAMDEncoderPresetAV1
   */
  preset?: kAMDEncoderPresetAV1;
}

/**
 * Configuration settings for AMD H.264 (AVC) video encoding.
 *
 * Extends {@link EncoderSettingsAMF} to provide H.264-specific options such as
 * profile and encoding preset.
 *
 * @see kAMDEncoderProfile264
 * @see kAMDEncoderPreset
 */
interface EncoderSettingsAMF264 extends EncoderSettingsAMF {
  /**
   * Specifies the H.264 profile to use for encoding.
   * Determines compression efficiency and compatibility.
   *
   * @default 'high'
   * @see kAMDEncoderProfile264
   */
  profile?: kAMDEncoderProfile264;

  /**
   * Defines the encoding preset used to balance quality and performance.
   *
   * @default 'quality'
   * @see kAMDEncoderPreset
   */
  preset?: kAMDEncoderPreset;
}

/**
 * Configuration settings for AMD HEVC (H.265) video encoding.
 *
 * Extends {@link EncoderSettingsAMF} to support HEVC-specific encoding options.
 *
 * @see kAMDEncoderPreset
 */
interface EncoderSettingsAMFHVEC extends EncoderSettingsAMF {
  /**
   * Defines the encoding preset to use.
   * Presets control the trade-off between encoding speed and compression quality.
   *
   * @default 'quality'
   * @see kAMDEncoderPreset
   */
  preset?: kAMDEncoderPreset;
}

/**
 * Configuration settings for Intel Quick Sync video encoding.
 *
 * Extends {@link VideoEncoderSettingsBase} with Intel-specific options for tuning encoding quality, rate control,
 * and performance characteristics.
 *
 * @see VideoEncoderSettingsBase
 */
interface EncoderSettingsQuickSync extends VideoEncoderSettingsBase {
  /**
   * Rate control method to use for encoding.
   *
   * Determines how bitrate is managed during video encoding.
   * Common options include `'CBR'` (Constant Bitrate), `'VBR'` (Variable Bitrate), `'CQP'` (Constant Quantization Parameter), and `'ICQ'`.
   *
   * @default 'CBR'
   *
   * @see kQuickSyncEncoderRateControl
   */
  rate_control?: kQuickSyncEncoderRateControl;

  /**
   * Constant Quantization Parameter (CQP) level.
   *
   * Sets a fixed quantizer for the entire stream. Only applies when
   * {@link rate_control} is `'CQP'`.
   *
   * Range: `1`–`51` (`1`–`63` for AV1).
   *
   * @default 23
   */
  cqp?: number;

  /**
   * Intelligent Constant Quality (ICQ) level.
   *
   * Lower values yield higher quality. Only applies when
   * {@link rate_control} is `'ICQ'`.
   *
   * Range: `1`–`51`.
   *
   * @default 23
   */
  icq_quality?: number;

  /**
   * Target usage or encoding preset that balances performance and quality.
   *
   * Ranges from `'TU1'` (slowest, highest quality) to `'TU7'` (fastest, lowest quality).
   *
   * @default 'TU4' — Balanced (Medium Quality)
   *
   * @see kQuickSyncTargetUsage
   */
  target_usage?: kQuickSyncTargetUsage;

  /**
   * Number of B-frames (bidirectional frames) used between reference frames.
   *
   * More B-frames can improve compression efficiency and video quality at the cost of increased latency and computational load.
   * Range: `0`–`3`.
   *
   * @default 3
   */
  bframes?: number;

  /**
   * Encoder latency mode.
   *
   * Lower latency reduces the encoder's internal queue at some cost in quality.
   *
   * @default 'normal'
   * @see kQuickSyncEncoderLatency
   * @since 0.34.9
   */
  latency?: kQuickSyncEncoderLatency;

  /**
   * @deprecated The QuickSync encoders do not read this value.
   */
  enhancements?: boolean;
}

/**
 * Configuration settings for H.264 encoding using Intel Quick Sync.
 *
 * Extends {@link EncoderSettingsQuickSync} with an optional H.264 profile setting.
 *
 * @see EncoderSettingsQuickSync
 */
interface EncoderSettingsQuickSync264 extends EncoderSettingsQuickSync {
  /**
   * Specifies the H.264 encoding profile to use.
   *
   * Determines compatibility and compression characteristics.
   * 
   * Common profiles include:
   * - `'baseline'` — For low-complexity, real-time encoding.
   * - `'main'` — Balances quality and compression; widely supported.
   * - `'high'` — Offers the best compression efficiency and quality.
   *
   * @default 'high' 
   * 
   * @see {@link kQuickSyncEncoderProfile264}
   */
  profile?: kQuickSyncEncoderProfile264;
}

/**
 * Configuration settings for HEVC (H.265) video encoding using Intel Quick Sync.
 *
 * Extends {@link EncoderSettingsQuickSync} to include HEVC-specific profile selection.
 *
 * @see {@link EncoderSettingsQuickSync}
 */
interface EncoderSettingsQuickSyncHEVC extends EncoderSettingsQuickSync {
  /**
   * Specifies the HEVC encoding profile.
   *
   * The default is `'main'`. This setting determines the feature set and compatibility of the encoded video.
   *
   * @see {@link kQuickSyncEncoderProfileHEVC}
   */
  profile?: kQuickSyncEncoderProfileHEVC;
}

/**
 * Configuration settings for AV1 video encoding using Intel Quick Sync.
 *
 * Extends {@link EncoderSettingsQuickSync} to include the AV1 profile.
 *
 * @see {@link EncoderSettingsQuickSync}
 * @since 0.34.9
 */
interface EncoderSettingsQuickSyncAV1 extends EncoderSettingsQuickSync {
  /**
   * Specifies the AV1 encoding profile.
   *
   * @default 'main'
   * @see {@link kQuickSyncEncoderProfileAV1}
   */
  profile?: kQuickSyncEncoderProfileAV1;
}

/**
 * Configuration options for the x264 software video encoder.
 *
 * Allows customization of encoding behavior including rate control, quality presets, profiles, and advanced tuning.
 *
 * @see {@link VideoEncoderSettingsBase}
 */
interface EncoderSettingsX264 extends VideoEncoderSettingsBase {
  /**
   * Specifies the rate control method for x264.
   * Common options include `'CBR'`, `'VBR'`, `'CRF'`, and `'ABR'`.
   *
   * @default 'CBR'
   *
   * @see {@link kX264EncoderRateControl}
   */
  rate_control?: kX264EncoderRateControl;

  /**
   * Constant Rate Factor (CRF) quality level.
   *
   * Lower values yield higher quality and larger files. Only applies when
   * {@link rate_control} is `'CRF'` or `'VBR'`.
   *
   * Range: `0`–`51`.
   *
   * @default 23
   */
  crf?: number;

  /**
   * Specifies the encoding speed/quality trade-off preset.
   * A slower preset provides better compression (quality per bitrate).
   *
   * @default `'veryfast'`
   *
   * @see {@link kX264EncoderPreset}
   */
  preset?: kX264EncoderPreset;

  /**
   * Sets the H.264 encoding profile.
   *
   * @default '' (no profile).
   *
   * @see {@link kX264EncoderProfile}
   */
  profile?: kX264EncoderProfile;

  /**
   * Specifies a tuning parameter to optimize the encoder for a specific type of content.
   *
   * @default '' (no tuning).
   *
   * @see {@link kX264EncoderTune}
   */
  tune?: kX264EncoderTune;

  /**
   * Additional x264 encoder options, provided as a space-separated string.
   *
   * @example
   * `"ref=4 bframes=2 me=umh subme=9"`.
   */
  x264opts?: string;

  /**
   * Whether to use a custom buffer size.
   *
   * @default `false`
   */
  use_bufsize?: boolean;

  /**
   * Custom buffer size (in kbps) to be used when `use_bufsize` is `true`.
   */
  buffer_size?: number;
}

/**
 * Configuration settings for the FFmpeg software AV1 encoders,
 * `'ffmpeg_svt_av1'` and `'ffmpeg_aom_av1'`.
 *
 * These encoders are listed only when the host's FFmpeg build includes them.
 *
 * @see {@link VideoEncoderSettingsBase}
 * @since 0.34.9
 */
interface EncoderSettingsFFmpegAV1 extends VideoEncoderSettingsBase {
  /**
   * Specifies the rate control method.
   *
   * @default 'CBR'
   * @see {@link kFFmpegAV1EncoderRateControl}
   */
  rate_control?: kFFmpegAV1EncoderRateControl;

  /**
   * Constant Quantization Parameter (CQP) level.
   *
   * Sets a fixed quantizer for the entire stream. Only applies when
   * {@link rate_control} is `'CQP'`.
   *
   * Range: `1`–`63`.
   *
   * @default 50
   */
  cqp?: number;

  /**
   * Speed preset, a number: higher is faster.
   *
   * Range: `6`–`12` for `'ffmpeg_svt_av1'`, `7`–`10` for `'ffmpeg_aom_av1'`.
   *
   * @default 8
   */
  preset?: number;

  /**
   * Custom FFmpeg encoder options, as space-separated `name=value` pairs.
   */
  ffmpeg_opts?: string;
}

/**
 * Configuration settings for the Intel QuickSync H.264 encoder.
 *
 * Allows selection of a specific H.264 encoding profile supported by QuickSync.
 *
 * @deprecated Use {@link EncoderSettingsQuickSync264} instead.
 * @see {@link VideoEncoderSettingsBase}
 */
interface EncoderSettingsQuickSyncH264 extends VideoEncoderSettingsBase {
  /**
   * Specifies the H.264 profile used during encoding.
   * Profiles define the encoding features and compatibility level.
   *
   * @default 'high'
   * @see {@link kQuickSyncEncoderProfile264}
   */
  profile?: kQuickSyncEncoderProfile264;
}


/**
 * Configuration object defining all required settings for capturing audio and video.
 *
 * This interface bundles video, audio, encoder, and source configuration
 * into a single structure used for initializing a capture session.
 */
interface CaptureSettings {
  /**
   * Settings related to video resolution, frame rate, and color configuration.
   *
   * @see {@link VideoSettings}
   */
  videoSettings: VideoSettings;

  /**
   * Settings related to input/output audio devices and application-specific audio capture.
   *
   * @see {@link AudioSettings}
   */
  audioSettings: AudioSettings;

  /**
   * Encoder settings used for video compression.
   *
   * @see {@link VideoEncoderSettingsBase}
   */
  videoEncoderSettings: VideoEncoderSettingsBase;

  /**
   * The audio encoder selected for encoding captured audio data.
   *
   * @see {@link AudioEncoderInfo}
   */
  audioEncoder: AudioEncoderInfo;

  /**
   * List of media sources to capture (e.g., display, window, or game).
   *
   * @see {@link CaptureSource}
   */
  sources: CaptureSource[];
}


/**
 * A builder interface for constructing a complete {@link CaptureSettings} configuration.
 *
 * Allows incremental addition of screen, game, and audio capture sources, as well as customization
 * of encoder and device settings. The builder supports chaining and returns a finalized
 * {@link CaptureSettings} object upon calling `build()`.
 *
 * @see {@link CaptureSettings}
 */
interface CaptureSettingsBuilder extends CaptureSettings {
  /**
   * Adds a screen (monitor) source to the capture settings.
   *
   * @param settings - The screen capture configuration.
   * @returns The builder instance for chaining.
   */
  addScreenSource(
    settings: MonitorCaptureSourceSettings,
  ): CaptureSettingsBuilder;

  /**
   * Adds a game source to the capture settings.
   *
   * @param settings - The game capture configuration.
   * @returns The builder instance for chaining.
   */
  addGameSource(settings: GameCaptureSourceSettings): CaptureSettingsBuilder;

  /**
   * Add Window video capture source
   * settings. Executable is mandatory.
   * @param settings
   */
  addWindowSource(
    settings: WindowCaptureSourceSettings,
  ): CaptureSettingsBuilder;

  /**
   * Add Electron window capture source
   * settings. Executable is optional.
   * @param browserWindow
   * @param settings
   */
  addBrowserWindowSource(
    browserWindow: BrowserWindow,
    setting: WindowCaptureSourceSettings,
  ): CaptureSettingsBuilder;

  /**
   * Add Image capture source
   * @param settings
   */
  addImageSource(settings: ImageCaptureSourceSettings): CaptureSettingsBuilder;

  /**
   * Add Color capture source
   * @param settings
   */
  addColorSource(settings: ColorCaptureSourceSettings): CaptureSettingsBuilder;

  /**
   * Adds an audio device for capturing input or output audio.
   *
   * @param params - Parameters identifying the audio device.
   * @param settings - Optional audio device settings.
   * @returns The builder instance for chaining.
   */
  addAudioCapture(
    params: AudioDeviceParams,
    settings?: AudioDeviceSettings,
  ): CaptureSettingsBuilder;

  /**
   * Adds the default system audio device (input or output) if not already added.
   *
   * @param type - The device type (`input` or `output`).
   * @param params - Optional configuration for default audio capture behavior.
   * @param settings - Optional audio device settings.
   * @returns The builder instance for chaining.
   */
  addAudioDefaultCapture(
    type: AudioDeviceType,
    params?: DefaultAudioDeviceParams,
    settings?: AudioDeviceSettings,
  ): CaptureSettingsBuilder;

  /**
   * Adds application-specific audio capture based on process name.
   *
   * @param param - Application audio capture parameters.
   * @param settings - Optional audio settings for the application.
   * @returns The builder instance for chaining.
   */
  addApplicationAudioCapture(
    param: ApplicationAudioCaptureParams,
    settings?: AudioDeviceSettings,
  ): CaptureSettingsBuilder;

  /**
   * Finalizes the capture configuration and returns a {@link CaptureSettings} object.
   *
   * @returns The completed capture settings.
   */
  build(): CaptureSettings;
}



/**
 * Optional parameters used to configure a {@link CaptureSettings} object before creation.
 *
 * This interface provides configuration for encoder selection, audio device handling,
 * and track separation logic for audio sources.
 *
 * @see {@link CaptureSettingsBuilder}
 * @see {@link AudioEncoderInfo}
 * @see {@link VideoEncoderInfo}
 */
interface CaptureSettingsOptions {
  /**
   * Encoder type to create the capture setting.
   * Default is the best default encoder detected (GPU → x264).
   */
  videoEncoder?: kSupportedEncodersTypes;

  /**
   * Audio encoder to use.
   * @default 'ffmpeg_aac'
   * Use `queryInformation().encoders.audio` to see the supported encoders.
   * 
   * @see {@link kKnownAudioEncodersTypes}
   */
  audioEncoder?: kKnownAudioEncodersTypes;

  /**
   * Whether to add default audio devices.
   * @default true
   */
  includeDefaultAudioSources?: boolean;

  /**
   *Automatically separate audio tracks.
   * When using the default audio sources, the input and output devices will be recorded to dedicated tracks (2 and 3),
   * and track number 1 will include both.
   */
  separateAudioTracks?: boolean;
}

/**
 * 
 * Provides information about the available GPU adapters and connected monitors.
 */
interface GraphicsInformation {
  /**
   * List of available graphics adapters on the system.
   * 
   * @see {@link AdapterInfo}
   */
  adapters: AdapterInfo[];

  /**
   * List of connected monitor displays and their associated information.
   * 
   * @see {@link MonitorInfo}
   */
  monitors: MonitorInfo[];
}

/**
 * Available audio and video encoders.
 * 
 * This interface provides access to lists of supported audio and video encoders
 * detected on the system. These encoders can be used for media capture or streaming tasks.
 */
interface EncoderInformation {
  /**
   * A list of available video encoders.
   * 
   * @see {@link VideoEncoderInfo}
   */
  video: VideoEncoderInfo[];

  /**
   * A list of available audio encoders.
   * 
   * @see {@link AudioEncoderInfo}
   */
  audio: AudioEncoderInfo[];
}

/**
 * Crash dump detail level for the OBS host process.
 * - `off`: no crash dumps are captured. The OBS text crash report is still
 *   written, and dump files already on disk are left untouched.
 * - `mini`: small dump (thread stacks + module list); the default.
 * - `full`: complete-memory dump; large — opt-in for debugging only.
 */
type CrashDumpType = 'off' | 'mini' | 'full';

/**
 * How OBS is hosted.
 * - `process`: OBS runs as its own standalone process; the default.
 * - `dll`: OBS runs inside a helper process launched by the app.
 */
type ObsHostMode = 'process' | 'dll';

/**
 * Lifecycle of the recording or replays output.
 *
 * | Value        | Meaning                                                              |
 * | ------------ | -------------------------------------------------------------------- |
 * | `idle`       | Not started.                                                         |
 * | `starting`   | Start accepted, output not running yet - OBS waits for a capture source to hook. |
 * | `active`     | Running and producing frames.                                        |
 *
 * An output stays `starting` until a capture source hooks. Since 0.35.2, when
 * the recorder gives up on hooking a game that still runs, and no other capture
 * source is left to wait for, the output stops with `CaptureSourceNotHooked` and
 * goes back to `idle`, whatever `autoShutdownOnGameExit`. Operations that need a
 * running output - `captureReplay`, `splitRecording` - fail with
 * `CaptureSourceNotHooked` while it is `starting`.
 *
 * @see {@link IOverwolfRecordingApi.getRecordingState}
 * @see {@link IOverwolfRecordingApi.getReplayState}
 */
type OutputState = 'idle' | 'starting' | 'active';

/**
 * Crash dump configuration for the OBS host process.
 */
interface CrashDumpOptions {
  /**
   * Dump detail level; defaults to `mini`. Set to `off` to disable crash dump
   * capture entirely. See {@link CrashDumpType}.
   */
  type?: CrashDumpType;

  /**
   * Max crash dumps to retain in `ow-obs/crashdumps`; the oldest are deleted
   * beyond this count. Positive integer, defaults to `3`.
   */
  maxFiles?: number;
}

/**
 * Configuration options for launching or customizing the recording application behavior.
 *
 * @see {@link CaptureSettings}
 * @see {@link EncoderSettingsX264}
 *
 * @example
 * ```ts
 * const options: RecordingAppOptions = {
 *   showDebugWindow: true,
 *   enableDebugLogs: true,
 *   maxLogFiles: 20,
 * };
 * ```
 */
interface RecordingAppOptions {
  /**
   * Whether to show the recorder capture (OBS) window during runtime.
   * Useful for debugging or development purposes.
   */
  showDebugWindow?: boolean;

  /**
   * Enables verbose debug logs for the recorder.
   * Can be used to troubleshoot issues during recording.
   */
  enableDebugLogs?: boolean;

  /**
   * Maximum number of OBS log files to retain under the recorder's
   * `ow-obs/logs` folder. Once the number of logs exceeds this value, the
   * oldest logs are gradually pruned.
   * Must be a positive integer. Defaults to `10`.
   */
  maxLogFiles?: number;

  /**
   * Tune OBS-host crash dumps. Mini-dump capture is on by default; these
   * options change the detail level and retention count, or turn capture off
   * entirely via `type: 'off'`.
   *
   * @see {@link CrashDumpOptions}
   */
  crashDumps?: CrashDumpOptions;

  /**
   * How to host OBS. Defaults to `process`.
   *
   * Applied the next time OBS starts, so changing it while a recording is
   * running does not affect that recording.
   *
   * @see {@link ObsHostMode}
   */
  hostMode?: ObsHostMode;
}


/**
 * Enumeration of possible error codes returned by the recording system.
 * Each error code represents a specific condition or failure during initialization,
 * execution, or finalization of a recording session.
 *
 * These codes help in identifying and handling recording-related issues.
 *
 * | Code    | Name                         | Description                                                                      |
 * | ------- | ---------------------------- | -------------------------------------------------------------------------------- |
 * | `-1001` | `Unknown`                    | Generic unknown error.                                                           |
 * | `-1000` | `ProcessTerminated`          | OBS process ended: a crash, or a restart after a hung stop.                      |
 * | `-999`  | `MissingBinaries`            | Missing binaries required for recording.                                         |
 * | `-998`  | `ConnectionOBSError`         | Failed to connect to the OBS process.                                            |
 * | `-997`  | `AlreadyRunning`             | Operation attempted while recording is already running.                          |
 * | `-996`  | `ElevationHelperMissing`     | Elevated game capture requested while the High Elevation Helper isn't installed. |
 * | `-995`  | `CaptureSourceNotHooked`     | Output accepted by OBS but not running yet - waiting for a capture source. As a stop reason: it never started, because no source hooked or the recorder gave up on hooking the game. |
 * | `-994`  | `CaptureSourceNotFound`      | A game or window capture source's target process wasn't found. Retryable.        |
 * | `-993`  | `CaptureSourceCreationFailed`| OBS refused to create the capture source. Not retryable.                         |
 * | `-992`  | `OBSNotReady`                | OBS accepted the connection but its core isn't initialized yet. Retryable.       |
 * | `-991`  | `VideoEncoderDriverOutdated` | The requested video encoder needs a newer GPU driver.                            |
 * | `-12`   | `SplitRecordingDisabled`     | Attempted to split recording when split recording is disabled.                   |
 * | `-11`   | `MissingOrInvalidParameters` | One or more required parameters are missing or invalid.                          |
 * | `-10`   | `NoActiveRecording`          | No active recording session found.                                               |
 * | `-8`    | `EncoderError`               | Encoder encountered an error.                                                    |
 * | `-7`    | `NoDiskSpaceError`           | Not enough disk space to complete the recording.                                 |
 * | `-4`    | `ProcessOutputError`         | Failed to process or finalize the output video file.                             |
 * | `-1`    | `BadPathError`               | Invalid or inaccessible output file path.                                        |
 * | `0`     | `Success`                    | Operation succeeded.                                                             |
 * | `1`     | `SuccessLowDiskSpace`        | Operation succeeded but stopped early due to low disk space.                     |
 * | `2`     | `SuccessWithError`           | Replay stopped while creating replay.                                            |
 *
 * @example
 * ```ts
 * function handleError(code: ErrorCode) {
 *   if (code === -1000) {
 *     console.error("OBS process crashed");
 *   }
 * }
 * ```
 */
type ErrorCode =
  | -1001 // Generic unknown error. 'Unknown'
  | -1000 // OBS process ended: a crash, or a restart after a hung stop. 'ProcessTerminated'
  | -999  // Missing binaries required for recording. 'MissingBinaries'
  | -998  // Failed to connect to the OBS process. 'ConnectionOBSError'
  | -997  // Operation attempted while recording is already running. 'AlreadyRunning'
  | -996  // Elevated game capture requested while the High Elevation Helper isn't installed. 'ElevationHelperMissing'
  | -995  // Output accepted by OBS but not running yet - waiting for a capture source, or stopped because none hooked. 'CaptureSourceNotHooked'
  | -994  // A game or window capture source's target process wasn't found. Retryable. 'CaptureSourceNotFound'
  | -993  // OBS refused to create the capture source. 'CaptureSourceCreationFailed'
  | -992  // OBS accepted the connection but its core isn't initialized yet. Retryable. 'OBSNotReady'
  | -991  // The requested video encoder needs a newer GPU driver. 'VideoEncoderDriverOutdated'
  | -12   // Attempted to split recording when split recording is disabled. 'SplitRecordingDisabled'
  | -11   // One or more required parameters are missing or invalid. 'MissingOrInvalidParameters'
  | -10   // No active recording session found. 'NoActiveRecording'
  | -8    // Encoder encountered an error. 'EncoderError'
  | -7    // Not enough disk space to complete the recording. 'NoDiskSpaceError'
  | -4    // Failed to process or finalize the output video file. 'ProcessOutputError'
  | -1    // Invalid or inaccessible output file path. 'BadPathError'
  | 0     // Operation succeeded. 'Success'
  | 1     // Operation succeeded but stopped early due to low disk space. 'SuccessLowDiskSpace'
  | 2;    // Replay stopped while creating replay. 'SuccessWithError'

/**
 * Base configuration options for video recording.
 * These settings apply to all recording sessions and allow customization
 * of format, audio routing, and shutdown behavior.
 *
 * @see {@link kFileFormat}
 * @see {@link AudioTracks}
 */
interface RecordingBaseOptions {
  /**
   * Specifies the container format for the output video file.
   * Common formats include `'fragmented_mp4'`, `'mkv'`, `'flv'`, etc.
   * @default `'fragmented_mp4'`
   *
   * @see {@link kFileFormat}
   */
  fileFormat?: kFileFormat;

  /**
   * Defines which audio track(s) should be used for recording.
   * If `separateAudioTracks` is enabled,
   * it may include multiple tracks such as `Track1`, `Track2`, and `Track3`.
   * 
   * @default `Track1`
   *
   * @see {@link AudioTracks}
   */
  audioTrack?: AudioTracks;

  /**
   * Automatically stops the recording when the game exits.
   * This only applies when recording with a Game capture source.
   */
  autoShutdownOnGameExit?: boolean;
}



/**
 * Configuration options for splitting video recordings.
 * 
 * These settings define how and when the recording should be split
 * based on time or file size. Supports manual split and optional full video backup.
 */
interface SplitOptions {
  /**
   * Enables manual split control via API or hotkey.
   */
  enableManual: boolean;

  /**
   * Automatically split the recording when it reaches the specified duration (in seconds).
   * If not set, time-based splitting is disabled.
   */
  maxTimeSecond?: number;

  /**
   * Automatically split the recording when the file size exceeds the specified size (in MB).
   * If not set, size-based splitting is disabled.
   */
  maxBySizeMB?: number;

  // /**
  //  * Record the full continuous video alongside the split video files.
  //  * This is only applicable when `splitType` is `'byTime'` or `'bySize'`.
  //  */
  // includeFullVideo?: boolean;

  // splitType?: VideoRecordingSplitType;
}

/**
 * Defines the configuration options for starting a recording session.
 * 
 * Extends {@link RecordingBaseOptions} and includes optional split settings and the output file path.
 *
 * @see {@link RecordingBaseOptions}
 */
interface RecordingOptions extends RecordingBaseOptions {
  /**
   * Configuration for splitting the video recording into smaller segments.
   * If not set, the recording will be saved as a single file.
   *
   * @see {@link SplitOptions}
   */
  split?: SplitOptions;

  /**
   * The full path to the output file (without the file extension).
   * This determines where the recorded video will be saved.
   *
   * @example
   * `"C:/Videos/MyGameRecording"`
   */
  filePath: string;
}

/**
 * Defines the configuration options for using the replay buffer.
 * 
 * Extends {@link RecordingBaseOptions} and includes additional properties
 * for managing replay specific behavior.
 *
 * @see {@link RecordingBaseOptions}
 */
interface ReplayOptions extends RecordingBaseOptions {
  /**
   * The length of the replay buffer in seconds.
   * This determines how much time will be retained in memory
   * before being written to disk on replay save.
   *
   * Must be at least `1`. A shorter buffer can not hold a playable segment,
   * and is rejected with a {@link RecorderError} carrying the
   * `MissingOrInvalidParameters` (-11) code.
   *
   * Example: `30` will capture the last 30 seconds before the save.
   */
  bufferSecond: number;

  /**
   * The root directory where replay videos will be saved.
   * This path must be accessible and writable by the recording service.
   *
   * Example: `"C:/Recordings/Replays"`
   */
  rootFolder: string;

  /**
   * How long (ms) a replays stop may take before it is forced. A forced stop
   * ends on the next frame and drops whatever the encoder had not caught up
   * on yet. If it still has not stopped 30 s later, OBS is restarted and
   * every running output is reported stopped with `ProcessTerminated`.
   * Defaults to `60000` ms.
   */
  stopReplaysKillTimeoutMs?: number;

  /**
   * @deprecated No effect. Stops are now forced and, if needed, OBS restarted
   * on a fixed schedule; see `stopReplaysKillTimeoutMs`.
   */
  criticalEncodeSkipRate?: number;
}

/**
 * Callback used to handle a replay video once it's available.
 *
 * @param replay - The replay video instance containing metadata and video data.
 * 
 * @see {@link ReplayVideo}
 * 
 * @example
 * ```ts
 * const onReplayReady: ReplayCallback = (replay) => {
 *   console.log('Replay path:', replay.filePath);
 * };
 * ```
 */
type ReplayCallback = (replay: ReplayVideo) => void;

/**
 * Callback invoked when a recording session stops.
 *
 * @param args - The arguments containing metadata and results about the stopped recording session.
 *
 * @see {@link RecordStopEventArgs}
 *
 * @example
 * ```ts
 * const handleStop: StopCallback = (args) => {
 *   console.log('Recording stopped. File saved to:', args.filePath);
 * };
 * ```
 */
type StopCallback = (args: RecordStopEventArgs) => void;

/**
 * Callback invoked when a recording is split into a new video file.
 *
 * @param videoInfo - Information about the newly created split video file.
 *
 * @see {@link SplitRecordArgs}
 *
 * @example
 * ```ts
 * const onSplit: SplitCallback = (videoInfo) => {
 *   console.log('Split video created at:', videoInfo.filePath);
 * };
 * ```
 */
type SplitCallback = (videoInfo: SplitRecordArgs) => void;

/**
 * Callback triggered when a recording starts successfully.
 *
 * @param args - Metadata and contextual details associated with the start of the recording.
 *
 * @see {@link RecordEventArgs}
 *
 * @example
 * ```ts
 * const onStart: StartCallback = (args) => {
 *   console.log('Recording started with ID:', args.sessionId);
 * };
 * ```
 */
type StartCallback = (args: RecordEventArgs) => void;

/**
 * Callback triggered when a replay recording is stopped.
 *
 * @param args - Details and metadata related to the stopped replay recording session.
 *
 * @see {@link RecordEventArgs}
 *
 * @example
 * ```ts
 * const onReplayStop: ReplayStopCallback = (args) => {
 *   console.log(`Replay stopped. Duration: ${args.duration}ms`);
 * };
 * ```
 */
type ReplayStopCallback = (args: RecordEventArgs) => void;

/**
 * Options used when capturing a replay segment from the active recording buffer.
 *
 * @example
 * ```ts
 * const replayOptions: CaptureReplayOptions = {
 *   fileName: 'epic-kill',
 *   pastDuration: 10000, // Capture last 10 seconds
 *   timeout: 5000         // Automatically stop after 5 seconds
 * };
 * recorder.captureReplay(replayOptions);
 * ```
 */
interface CaptureReplayOptions {
  /**
   * Replay file name (without extension).
   * This value will be used to generate the final video file name.
   */
  fileName: string;

  /**
   * The video length, in milliseconds, to include prior to the time this method is called.
   * This allows capturing moments that happened just before the replay trigger.
   *
   * A clip must start on a keyframe, so it starts on the last keyframe before
   * that point and can be up to one keyframe interval longer than asked. Set
   * `keyint_sec` (e.g. `1`) in the video encoder settings for tighter clips.
   */
  pastDuration: number;

  /**
   * (Optional) Duration in milliseconds to automatically stop the replay after it starts.
   * 
   * - If set to `0`, the replay will include only the `pastDuration` segment (instant clip).
   * - If not set, you must explicitly stop the replay using the `ActiveReplay` handle.
   */
  timeout?: number;
}

/**
 * When a recording's first video frame, and the first video frame of the file
 * an event is about, were composited, on two clocks: UTC and the Windows
 * QueryPerformanceCounter (QPC).
 *
 * The times are the frames' composite time: a time `t` (microseconds) in a file's
 * timeline was composited at `fileFirstFrameUnixUs + t`; in the recording's first
 * file (and in the full video) at `recordingFirstFrameUnixUs + t`.
 *
 * The UTC values compare with `Date.now() * 1000` taken on the same machine.
 * Each is read when its own file starts: if Windows steps the wall clock during
 * the recording, the UTC values differ from their QPC difference by that step.
 * QPC is the steady clock to compare by.
 *
 * Every value is below 2^53 (QPC runs at 10 MHz on Windows 10 and later),
 * so it is an exact `number`.
 *
 * @example
 * ```ts
 * recorder.on('recording-stopped', (args) => {
 *   const timing = args.frameTiming;
 *   if (!timing) {
 *     return;
 *   }
 *   // an app event noted with Date.now() at eventMs, as a video time
 *   const videoTimeMs = eventMs - timing.recordingFirstFrameUnixUs / 1000;
 * });
 * ```
 *
 * @see {@link RecordStopEventArgs}
 * @see {@link SplitRecordArgs}
 */
interface FrameTiming {
  /**
   * QPC ticks per second (`QueryPerformanceFrequency`).
   */
  qpcFrequency: number;

  /**
   * The recording's first video frame (the first file's first frame),
   * as raw QPC ticks. The same on every event of a recording.
   */
  recordingFirstFrameQpc: number;

  /**
   * The recording's first video frame, as UTC microseconds since 1970.
   * The same on every event of a recording.
   */
  recordingFirstFrameUnixUs: number;

  /**
   * The first video frame of the file the event is about
   * (on a split the file that closed, on stop the last file), as raw QPC ticks.
   * `undefined` when that file has no first frame.
   */
  fileFirstFrameQpc?: number;

  /**
   * The first video frame of the file the event is about,
   * as UTC microseconds since 1970.
   * `undefined` when that file has no first frame.
   */
  fileFirstFrameUnixUs?: number;
}

/**
 * Information about a completed recording event,
 * including file path, status, error (if any), and stats.
 *
 * @example
 * ```ts
 * const handleRecordingStopped = (args: RecordEventArgs) => {
 *   if (args.error) {
 *     console.error('Recording failed:', args.error);
 *   } else {
 *     console.log('Recording saved to:', args.filePath);
 *   }
 * };
 * ```
 */
interface RecordEventArgs {
  /**
   * The full file path to the saved video recording.
   * `undefined` if the recording failed.
   */
  filePath?: string;

  /**
   * A descriptive error message if the recording failed to complete successfully.
   * `undefined` if no error occurred, 
   */
  error?: string;

  /**
   * The reason the recording was stopped, either by the user or due to an error.
   * This can be a predefined {@link ErrorCode} or a custom numeric value.
   */
  reason?: ErrorCode | number;

  /**
   * Performance and runtime statistics collected during the recording session,
   * such as frame rate, dropped frames, or encoding stats.
   */
  stats?: RecorderStats;
}

/**
 * Provides additional details about a completed recording session,
 * extending {@link RecordEventArgs} with more specific metadata
 * related to the stop event.
 *
 * @example
 * ```ts
 * const onRecordingStopped = (args: RecordStopEventArgs) => {
 *   if (args.hasError) {
 *     console.warn('Recording stopped with error:', args.error);
 *   } else {
 *     console.log(`Recording saved to ${args.filePath}`);
 *     console.log(`Duration: ${args.duration}ms`);
 *     console.log(`Splits: ${args.splitCount}`);
 *   }
 * };
 * ```
 *
 * @see {@link RecordEventArgs}
 */
interface RecordStopEventArgs extends RecordEventArgs {
  /**
   * The total duration of the video in milliseconds,
   * available when the recording ends successfully.
   * `0` when OBS ended before the recording stopped (`ProcessTerminated`).
   */
  duration?: number;

  /**
   * Indicates whether the recording ended due to an error.
   * `true` if an error occurred during recording.
   */
  hasError: boolean;

  /**
   * The number of split segments created during the recording.
   */
  splitCount?: number;

  /**
   * The epoch timestamp (in milliseconds) representing
   * when the recording started, precise only to the whole second.
   * Use `frameTiming` for the exact time.
   * `0` when OBS ended before the recording stopped (`ProcessTerminated`).
   */
  startTimeEpoch?: number;

  /**
   * When the recording's first video frame and the last file's first video frame
   * were composited, to the microsecond.
   * `undefined` when no frame was written (the recording never started,
   * OBS ended before the recording stopped).
   */
  frameTiming?: FrameTiming;
}

/**
 * Information about a split video segment created during an ongoing recording.
 * This extends {@link RecordEventArgs} with specific details for split-related events.
 *
 * @example
 * ```ts
 * const onSplit = (args: SplitRecordArgs) => {
 *   console.log(`Split #${args.splitCount} created: ${args.filePath}`);
 *   console.log(`Next segment will be saved to: ${args.nextFilePath}`);
 * };
 * ```
 *
 * @see {@link RecordEventArgs}
 */
interface SplitRecordArgs extends RecordEventArgs {
  /**
   * Duration of the current split segment in milliseconds.
   */
  duration: number;

  /**
   * The current split index. Indicates how many splits have occurred so far.
   */
  splitCount: number;

  /**
   * File path of the next recording segment that will be created after this split.
   */
  nextFilePath: string;

  /**
   * Epoch timestamp (in milliseconds) of when the current split began,
   * precise only to the whole second.
   * Use `frameTiming` for the exact time.
   */
  startTimeEpoch?: number;

  /**
   * When the recording's first video frame and this file's first video frame
   * were composited, to the microsecond.
   * `undefined` when the host had no first frame for the recording.
   */
  frameTiming?: FrameTiming;
}

/**
 * Metadata and statistics about a replay video created from a buffered recording.
 * Extends {@link RecordEventArgs} with replay specific information.
 *
 * @example
 * ```ts
 * const handleReplayComplete = (replay: ReplayVideo) => {
 *   console.log(`Replay saved to: ${replay.filePath}`);
 *   console.log(`Replay duration: ${replay.duration}ms`);
 *   console.log(`Replay started at: ${new Date(replay.startTimeEpoch).toISOString()}`);
 * };
 * ```
 *
 * @see {@link RecordEventArgs}
 */
interface ReplayVideo extends RecordEventArgs {
  /**
   * Duration of the replay video in milliseconds.
   * `0` when OBS ended before the replay was saved (`ProcessTerminated`).
   */
  duration: number;

  /**
   * Epoch UTC timestamp (in milliseconds) of when the replay started (first frame),
   * precise only to the whole second.
   * Use `frameTiming` for the exact time.
   * `0` when OBS ended before the replay was saved (`ProcessTerminated`).
   */
  startTimeEpoch: number;

  /**
   * When the replay's first video frame was composited, to the microsecond.
   * A replay is one file: the `recording*` and `file*` values are both its
   * first frame, so a time `t` in the replay was composited at
   * `recordingFirstFrameUnixUs + t`.
   * `undefined` when no frame was written (the replay failed, or OBS ended
   * before it was saved).
   */
  frameTiming?: FrameTiming;
}

/**
 * Manages an ongoing replay capture session.
 * Provides control over stopping the active replay either immediately or after a timeout.
 *
 * @example
 * ```ts
 * if (recorder.activeReplay) {
 *   recorder.activeReplay.stop((replay) => {
 *     console.log('Replay complete:', replay.filePath);
 *   });
 * }
 * ```
 *
 * @see {@link ReplayCallback}
 */
interface ActiveReplay {
  /**
   * Callback executed once the replay completes.
   */
  callback?: ReplayCallback;

  /**
   * The current replay timeout in milliseconds, if it has been set.
   */
  readonly timeout?: number;

  /**
   * Immediately stops the active replay.
   *
   * @param callback Optional callback to set or override the existing complete callback.
   */
  stop(callback?: ReplayCallback): void;

  /**
   * Stops the replay after the given timeout.
   *
   * @param timeout Time in milliseconds to wait before stopping the replay.
   * @param callback Optional callback to set or override the existing complete callback.
   */
  stopAfter(timeout: number, callback?: ReplayCallback): void;
}

/**
 * Provides real-time performance statistics of the Recorder.
 * Useful for monitoring system load and diagnosing performance issues during recording.
 *
 * @example
 * ```ts
 * const stats: RecorderStats = recorder.getStats();
 * console.log(`CPU Usage: ${stats.cpuUsage}%`);
 * ```
 */
interface RecorderStats {
  /**
   * Current CPU usage percentage by the recording process.
   */
  cpuUsage: number;

  /**
   * Amount of memory (in megabytes) currently used by the Recorder.
   */
  memoryUsage: number;

  /**
   * Available disk space (in megabytes) on the storage device used for recording.
   */
  availableDiskSpace: number;

  /**
   * Frames per second currently being rendered by the Recorder.
   */
  activeFps: number;

  /**
   * Average time (in milliseconds) taken to render a single frame.
   */
  averageFrameRenderTime: number;

  /**
   * Number of frames skipped in the rendering thread due to performance constraints.
   */
  renderSkippedFrames: number;

  /**
   * Total number of frames rendered by the rendering thread.
   */
  renderTotalFrames: number;

  /**
   * Number of frames skipped in the output thread due to performance constraints.
   */
  outputSkippedFrames: number;

  /**
   * Total number of frames processed and output by the output thread.
   */
  outputTotalFrames: number;
}

/**
 * What a 'performance-warning' measured. Both show as a choppy or frozen
 * video, but different settings fix them.
 * - `encoding-lag`: the encoder could not keep up, so frames were skipped and
 *   the previous one repeated. The video also falls behind real time, so clips
 *   and recordings can hold older footage than requested. Use a faster encoder
 *   preset, a lower resolution or frame rate, or another encoder. Bitrate has
 *   little effect.
 * - `rendering-lag`: the recorder could not compose frames in time, usually
 *   because the game takes the whole GPU. Lower the frame rate (most effective)
 *   or the resolution; an encoder change does not help.
 */
type PerformanceWarningType = 'encoding-lag' | 'rendering-lag';

/**
 * Reported with the 'performance-warning' event.
 *
 * Measured since the recording or replays started, after a warm-up of 1000
 * rendered frames, and over at least 1000 more.
 */
interface PerformanceWarningArgs {
  type: PerformanceWarningType;

  /**
   * Percentage of frames skipped, 0 to 100.
   */
  percentage: number;

  /**
   * Number of frames skipped.
   */
  skippedFrames: number;

  /**
   * Number of frames measured: frames sent to the encoder for `encoding-lag`,
   * rendered frames for `rendering-lag`.
   */
  totalFrames: number;
}

/**
 * Recording error information including a specific error code and description.
 * Useful for detailed debugging and error handling during recording operations.
 *
 * @example
 * ```ts
 * try {
 *   await recorder.start();
 * } catch (error) {
 *   if (error instanceof RecorderError) {
 *     console.error(`Recording failed with code ${error.codeStr}: ${error.message}`);
 *   }
 * }
 * ```
 */
export class RecorderError extends Error {
  /**
   * Numeric error code identifying the specific recording error.
   * @see {@link ErrorCode}
   */
  code: ErrorCode;

  /**
   * Human-readable string that maps to the error code.
   */
  codeStr: string;

  /**
   * Optional internal error for more detailed debugging.
   */
  internalError?: Error;
}

/**
 * API interface for managing Overwolf's recording and replay capture services.
 * Includes methods for starting/stopping recordings, replays, configuring capture settings, and querying system capabilities.
 *
 * @see {@link RecordingOptions}
 * @see {@link ReplayOptions}
 * @see {@link RecorderError}
 * @see {@link CaptureSettings}
 * @see {@link RecordingInformation}
 */
interface IOverwolfRecordingApi {
  /**
   * Global runtime options for the recording app (e.g., debug options, override paths).
   *
   * @see {@link RecordingAppOptions}
   */
  options: RecordingAppOptions;

  /**
   * Overlay package version.
   */
  readonly version: string;

  /**
   * Path to ffmpeg executable
   */
  readonly ffmpegPath: string;

  /**
   * Path to ffprobe executable
   */
  readonly ffprobePath: string;

  /**
   * Path to OBS binaries folder.
   */
  readonly binFolderPath: string;

  /**
   * Whether a recording or a replays service has been started and not yet
   * stopped - `true` for both the `starting` and `active` states.
   *
   * @see {@link getRecordingState}
   * @see {@link getReplayState}
   */
  isActive(): Promise<boolean>;

  /**
   * Whether a recording has been started and not yet stopped.
   *
   * `true` from the moment {@link startRecording} resolves, including while the
   * output is still `starting` - waiting for a capture source to hook - so it
   * does not mean frames are being written.
   *
   * @see {@link getRecordingState} to tell those apart.
   */
  isRecordingActive(): Promise<boolean>;

  /**
   * Whether a replays service has been started and not yet stopped.
   *
   * `true` from the moment {@link startReplays} resolves, including while the
   * buffer is still `starting` - waiting for a capture source to hook - so it
   * does not mean the buffer holds any footage.
   *
   * @see {@link getReplayState} to tell those apart.
   */
  isReplayActive(): Promise<boolean>;

  /**
   * The recording output's current state.
   *
   * @example
   * ```ts
   * if (await recorder.getRecordingState() === 'starting') {
   *   // started, but no capture source has hooked yet - nothing is written
   * }
   * ```
   *
   * @see {@link OutputState}
   */
  getRecordingState(): Promise<OutputState>;

  /**
   * The replays buffer's current state.
   *
   * {@link captureReplay} fails with `CaptureSourceNotHooked` while this is
   * `starting`, since the buffer holds no footage yet.
   *
   * @see {@link OutputState}
   */
  getReplayState(): Promise<OutputState>;

  /**
   * Queries supported encoders, audio/video devices, and configuration options.
   *
   * The result also includes the current Xbox Game DVR state (`xboxDVR`).
   *
   * @param overrideCache If `true`, bypasses cached result and queries OBS directly.
   * @returns A promise that resolves to the full recording capability information.
   * @see {@link RecordingInformation}
   */
  queryInformation(overrideCache?: boolean): Promise<RecordingInformation>;

  /**
   * Returns whether Xbox Game DVR is enabled, checking both the
   * `GameDVR_Enabled` and `AppCaptureEnabled` registry values.
   *
   * @returns A promise that resolves to the current Xbox Game DVR state.
   * @see {@link XboxDVRInfo}
   */
  isXboxDVREnabled(): Promise<XboxDVRInfo>;

  /**
   * Disables Xbox Game DVR by setting `AppCaptureEnabled` and
   * `GameDVR_Enabled` to `0` in the registry.
   *
   * @returns A promise that resolves once the values have been written.
   */
  disableXboxDVR(): Promise<void>;

  /**
   * Creates a capture settings builder instance to configure video/audio sources.
   *
   * @param options Optional base options to initialize the settings.
   * @returns A builder used to construct a complete {@link CaptureSettings} object.
   * @see {@link CaptureSettingsBuilder}
   */
  createSettingsBuilder(
    options?: CaptureSettingsOptions
  ): Promise<CaptureSettingsBuilder>;

  /**
   * Starts a video recording session.
   *
   * Fires the `'recording-started'` event when recording begins.
   * Fires the `'recording-stopped'` event when stopped manually, via error, or when the game exits.
   *
   * @param options Recording options such as file path, format, and split config.
   * @param setting Optional capture settings to define sources.
   * @param listener Optional callback for the stop event (overrides global listener).
   * @throws {@link RecorderError} if recording fails to start.
   */
  startRecording(
    options: RecordingOptions,
    setting?: CaptureSettings,
    listener?: StopCallback
  ): Promise<void>;

  /**
   * Stops the active recording.
   *
   * @param listener Optional callback to handle the stop result.
   * @returns A promise that resolves when recording has fully stopped.
   * @see {@link StopCallback}
   */
  stopRecording(listener?: StopCallback): Promise<void>;

  /**
   * Splits the current recording into a new file.
   * Fires `'recording-split'` once the new file is created.
   *
   * @param listener Optional callback triggered on successful split.
   * @throws {@link RecorderError} if splitting fails.
   * @see {@link SplitCallback}
   */
  splitRecording(listener?: SplitCallback): Promise<void>;

  /**
   * Starts replay capture service in memory.
   *
   * Fires the `'replays-started'` event on success.
   *
   * @param options Replay configuration such as buffer length and paths.
   * @param setting Optional capture settings for the replay session.
   * @throws {@link RecorderError} if replays fail to start.
   * @see {@link ReplayOptions}
   */
  startReplays(
    options: ReplayOptions,
    setting?: CaptureSettings
  ): Promise<void>;

  /**
   * Stops the active replay session.
   *
   * Fires `'replays-stopped'` upon success.
   * @throws {@link RecorderError} if stop fails.
   */
  stopReplays(): Promise<void>;

  /**
   * Captures a replay from the memory buffer.
   * Returns an {@link ActiveReplay} object to control the replay after creation.
   *
   * @param option Replay capture parameters (filename, duration).
   * @param callback Optional callback for when replay is ready.
   * @returns A promise resolving to an {@link ActiveReplay} controller object.
   * @throws {@link RecorderError}
   */
  captureReplay(
    option: CaptureReplayOptions,
    callback?: ReplayCallback
  ): Promise<ActiveReplay>;

  /**
   * Registers games to monitor and track for launch/exit detection.
   *
   * @param filter Filtering rules for which games to track.
   */
  registerGames(filter: GamesFilter): Promise<void>;

  /**
   * Updates runtime settings for an audio device while recording.
   *
   * @param device Updated device settings.
   * @see {@link AudioDeviceSettingsUpdateInfo}
   * @since 0.32.0
   */
  updateAudioDevice(device: AudioDeviceSettingsUpdateInfo): Promise<void>;

  /**
   * Set a source to transform.
   * 
   * Defines how the source will be rendered (for example, position, scale, crop, etc.).
   * Throws an error if the source is not found or if the transform is invalid.
   * 
   * @param sourceTransform
   */
  setSourceTransform(sourceTransform: SourceTransform): Promise<void>;

  /**
   * Enables recording of Vulkan games. Without it a Vulkan game can record a
   * black video.
   *
   * The registration stays in place across restarts and app updates, so your
   * app needs to make it only once: check `getVulkanLayerStatus()` when your
   * app starts and call this only when `registered` is `false`. The utility
   * keeps the registered layer up to date on every start. The call shows no
   * prompt, and calling it again is harmless.
   *
   * @returns A promise that resolves to the layer's status for your app.
   * @throws {@link UtilityApiError} setup failed - log `err.message`
   * @throws `Error` the utility package is not loaded, or is older than 2.12.1
   * @see {@link VulkanLayerStatus}
   *
   * @remarks
   * Forwards to the utility package's `registerVulkanLayer()`: it is the same
   * registration, and it covers the overlay too.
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
  registerVulkanLayer(): Promise<VulkanLayerStatus>;

  /**
   * Undoes `registerVulkanLayer()` for your app. Other ow-electron apps are
   * not affected.
   *
   * @returns A promise that resolves once the layer is unregistered.
   * @throws {@link UtilityApiError} not running as administrator - nothing was changed; call again as administrator
   * @throws `Error` the utility package is not loaded, or is older than 2.12.1
   *
   * @remarks
   * Forwards to the utility package's `unregisterVulkanLayer()`.
   *
   * If your app registered it while running as administrator, this call needs
   * administrator rights too. Without them it fails and changes nothing; call
   * it again as administrator.
   */
  unregisterVulkanLayer(): Promise<void>;

  /**
   * Whether `registerVulkanLayer()` is in effect for your app. Forwards to
   * the utility package's `getVulkanLayerStatus()`.
   *
   * @returns A promise that resolves to the layer's status for your app.
   * Never rejects: when the utility package is not loaded, or is older than
   * 2.12.1, both fields are `false`.
   * @see {@link VulkanLayerStatus}
   */
  getVulkanLayerStatus(): Promise<VulkanLayerStatus>;

  /** @event Fired when a registered game is launched. */
  on(eventName: 'game-launched', listener: (gameInfo: GameInfo) => void): this;

  /** @event Fired when a registered game process exits. */
  on(eventName: 'game-exit', listener: (gameInfo: GameInfo) => void): this;

  /** @event Fired when a recording session begins. */
  on(eventName: 'recording-started', listener: StartCallback): this;

  /** @event Fired when a recording session ends. */
  on(eventName: 'recording-stopped', listener: StopCallback): this;

  /** @event Fired when a recording is split into a new file. */
  on(eventName: 'recording-split', listener: SplitCallback): this;

  /** @event Fired when replay service starts. */
  on(eventName: 'replays-started', listener: StartCallback): this;

  /** @event Fired when replay service stops. */
  on(eventName: 'replays-stopped', listener: ReplayStopCallback): this;

  /** @event Fired when a replay video has been captured. */
  on(eventName: 'replay-captured', listener: ReplayCallback): this;

  /**
   * @event Fired periodically with recorder performance metrics.
   *
   */
  on(eventName: 'stats', listener: (args: RecorderStats) => void): this;

  /**
   * @event Fired on every 5% rise of skipped frames while recording or replays
   * run (5%, 10%, ...).
   *
   * The recorder only reports; lowering the capture settings is the caller's
   * decision. See {@link PerformanceWarningType} for what helps.
   */
  on(
    eventName: 'performance-warning',
    listener: (args: PerformanceWarningArgs) => void,
  ): this;
}


// --- modules\packages.d.ts ---
// -----------------------------------------------------------------------------
//
/**
 * Provides access to all available Overwolf APIs bundled in the Electron Overwolf Packages management.
 *
 * This interface extends `overwolf.packages.OverwolfPackageManager` and consolidates
 * access to key subsystems such as:
 * - `recorder`&mdash;video capture and replay features
 * - `overlay`&mdash;in-game overlay window management and hotkeys
 * - `utility`&mdash;game tracking and scanning utilities
 * - `crn`&mdash;crash report and notification system
 * - `gep`&mdash;subscribe to real-time in-game events and info updates
 * from supported games.
 *
 * It acts as a unified entry point for interacting with Overwolf's capabilities within a packaged app.
 * @packageDocumentation
 * @example
 * ```ts
 * const app = overwolf.packages as OWPackages;
 *
 * // Start tracking game launch/exit events
 * app.utility.trackGames({ includeUnsupported: true });
 *
 * // Register for game launch
 * app.utility.on('game-launched', (gameInfo) => {
 *   console.log('Game launched:', gameInfo.name);
 * });
 *
 * // Start recording
 * await app.recorder.startRecording({
 *   filePath: 'C:/Videos/gameplay',
 *   audioTrack: 1
 * });
 * ```
 */
interface OWPackages extends overwolf.packages.OverwolfPackageManager {
  /**
   * Access to Overwolf's video recording and replay functionality.
   */
  recorder: IOverwolfRecordingApi;

  /**
   * Access to overlay-related APIs such as window creation, input control, and hotkeys.
   */
  overlay: IOverwolfOverlayApi;

  /**
   * Access to utility APIs for game launch tracking and game scanning.
   */
  utility: IOverwolfUtilityApi;

  /**
   * Access to Content Recommendation Notification (CRN) APIs.
   */
  crn: IOverwolfCRNApi;

  /**
   * Allows your app to subscribe to real-time in-game events and info updates from supported games.
   */
  gep: OverwolfGameEventPackage;
}

/**
 * Augments the base `OverwolfPackageManager` so that `app.overwolf.packages`
 * is fully typed without any casting or manual global.d.ts augmentation in
 * the consuming project.
 */
declare global {
  namespace overwolf {
    namespace packages {
      interface OverwolfPackageManager {
        /** Access to Overwolf's video recording and replay functionality. */
        recorder: IOverwolfRecordingApi;
        /** Access to overlay-related APIs such as window creation, input control, and hotkeys. */
        overlay: IOverwolfOverlayApi;
        /** Access to utility APIs for game launch tracking and game scanning. */
        utility: IOverwolfUtilityApi;
        /** Access to Content Recommendation Notification (CRN) APIs. */
        crn: IOverwolfCRNApi;
        /** Subscribe to real-time in-game events and info updates from supported games. */
        gep: OverwolfGameEventPackage;
      }
    }
  }
}


// --- modules\overlay.d.ts ---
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


// --- modules\gep.d.ts ---
/**
 * The *Game Events Provider* (GEP) APIs allow your app to subscribe to real-time in-game events and info updates
 * from supported games. GEP detects when a supported game launches, tracks gameplay state, and emits structured
 * events your app can react to.
 *
 * ## Game detection
 * When a supported game is detected, the `game-detected` event fires. Call `event.enable()` inside the listener
 * to activate GEP for that game. If the game is running with elevated privileges, the
 * `elevated-privileges-required` event fires instead — your app must also run as administrator for events to be
 * captured.
 *
 * ## Features and info updates
 * Before events flow, call `setRequiredFeatures` with the feature names your app needs. GEP will only emit
 * `new-info-update` and `new-game-event` events for features you have registered. Use `getFeatures` to query
 * which features a game supports, and `getInfo` to read the current game state at any point.
 *
 * ## Supported events
 * - `new-game-event` — a discrete in-game event (kill, death, match start, etc.)
 * - `new-info-update` — a change to a persistent game info value (health, score, map, etc.)
 * - `game-detected` — a supported game process was found; call `event.enable()` to start GEP
 * - `game-exit` — the tracked game process has exited
 * - `elevated-privileges-required` — the game is running as administrator
 * - `error` — an internal GEP error occurred
 *
 * @packageDocumentation
 */

// -----------------------------------------------------------------------------
// ow-electron packages
/**
 * Game Events game detection Event.
 *
 * Passed to the `game-detected` listener — call `enable()` on this object to activate Game Events for the detected game.
 */
interface GepGameLaunchEvent {
  enable: () => void;
}

/**
 * Game Events Package interface.
 *
 * Provides methods to query supported games and features, configure the required features for a game, and subscribe to game event and info update streams.
 */
interface OverwolfGameEventPackage extends NodeJS.EventEmitter {
  /**
   * Returns an array of supported Game Event Features for a game.
   *
   * @param gameId - Game ID of the targeted game.
   * @returns Promise resolving to an array of supported game features.
   */
  getFeatures(gameId: number): Promise<string[]>;

  /**
   * Sets the requires Game Event Features for a given game ID.
   *
   * @param gameId - Game ID of the targeted game.
   * @param features - Array of required Game Event Features.
   * @returns Promise reporting the success of the operation.
   */
  setRequiredFeatures(
    gameId: number,
    features: string[] | undefined
  ): Promise<void>;

  /**
   * Returns an array of Game Events supported games.
   *
   * @returns Promise resolving to the supported games.
   */
  getSupportedGames(): Promise<{
    name: string;
    id: number;
  }[]>;

  /**
   * Returns the target game's current Game Info.
   *
   * @param gameId - Game ID of the targeted game.
   * @returns Promise resolving to the targeted game's current Game Info.
   */
  getInfo(gameId: number): Promise<any>;

  /**
   * Register listener for Game Info Updates.
   *
   * @param eventName - Name of the node event ('new-info-update').
   * @param listener - The listener that will be invoked when this event is fired.
   * @returns The current instance of the Overwolf Game Events Package.
   */
  on(
    eventName: 'new-info-update',
    listener: (event: Event, gameId: number, data: gep.InfoUpdate) => void
  ): this;

  /**
   * Register listener for New Game Events.
   *
   * @param eventName - Name of the node event ('new-game-event').
   * @param listener - The listener that will be invoked when this event is fired.
   * @returns The current instance of the Overwolf Game Events Package.
   */
  on(
    eventName: 'new-game-event',
    listener: (event: Event, gameId: number, data: gep.GameEvent) => void,
  ): this;

  /**
   * Register listener for a game being detected.
   * Calling `event.enable()` to start gep for this game.
   *
   * @param eventName - Name of the node event ('game-detected').
   * @param listener - The listener that will be invoked when this event is fired.
   * @returns The current instance of the Overwolf Game Events Package.
   */
  on(
    eventName: 'game-detected',
    listener: (event: GepGameLaunchEvent, gameId: number, name: string, ...args: any[]) => void,
  ): this;

  /**
   * Register listener for a game exit event.
   *
   * @param eventName - Name of the node event ('game-exit').
   * @param listener - The listener that will be invoked when this event is fired.
   * @returns The current instance of the Overwolf Game Events Package.
   */
  on(
    eventName: 'game-exit',
    listener: (event: Event, gameId: number, gameName: string, pid: number, processName: string, processPath: string, commandLine: string) => void,
  ): this;

  /**
   * Register listener for when a detected game is ran as administrator.
   * If this fires, it means the app must also run as administrator in order for Game Events to be detected.
   *
   * @param eventName - Name of the node event ('elevated-privileges-required').
   * @param listener - The listener that will be invoked when this event is fired.
   * @returns The current instance of the Overwolf Game Events Package.
   */
  on(
    eventName: 'elevated-privileges-required',
    listener: (event: Event, gameId: number, name: string, pid: number) => void,
  ): this;

  /**
   * Register listener for errors thrown by the Game Events Provider Package.
   *
   * @param eventName - Name of the node event ('error' or the `errorMonitor` symbol).
   * @param listener - The listener that will be invoked when this event is fired.
   * @returns The current instance of the Overwolf Game Events Package.
   */
  on(
    eventName: 'error',
    listener: (event: Event, gameId: number, error: string, ...args: any[]) => void,
  ): this;
}

/**
 * Namespace for GEP-related interfaces.
 *
 * Contains the shared data types used to type the payloads received in `new-game-event` and `new-info-update` listeners.
 */
  declare namespace gep {
  /**
   * Interface defining a Game Event's structure.
   *
   * Received as the `data` argument in a `new-game-event` listener, representing a single discrete in-game occurrence.
   */
  interface GameEvent {
    /**
     * The game id of the game the Event comes from.
     */
    gameId: number;
    /**
     * The feature the Event belongs to.
     */
    feature: string;
    /**
     * The name of the Event.
     */
    key: string;
    /**
     * The value of the Event.
     */
    value: any;
  }

  /**
   * Interface defining an Info Update's structure.
   *
   * Extends `GameEvent` with a `category` field and is received as the `data` argument in a `new-info-update` listener, representing a change to a persistent game state value.
   */
  interface InfoUpdate extends GameEvent {
    /**
     * The category the Info Item belongs to.
     */
    category: string;
  }
}

// --- modules\crn.d.ts ---
/**
 * The *Content Recommendation Notification* (CRN) APIs give you tools to help manage the content notification settings in your app. 
 * 
 * CRN is a tool that recommends new apps for players that could offer them more value, and enhance their gaming experience.
 * 
 * @packageDocumentation
 */
// -----------------------------------------------------------------------------

/**
 * Used to create cancellable or abortable event.
 *
 * @example
 * crnApi.on('before-notification', (event: ICRNEvent) => {
 *  // Check if the notification should be shown
 *  if (!shouldShowNotification()) {
 *    event.abort();
 *   }
 * });
 *
 */
export interface ICRNEvent {
  /**
   *  Cancels the ongoing event, stopping its propagation or execution.
   * 
   */
  abort: () => void;
}



/**
 * All supported notification actions.
 *
 * Represents the different ways a user or the system can
 * interact with or dismiss a notification. It is useful for analytics,
 * handling UI state changes, or triggering specific behavior based on
 * user intent or automated conditions.
 *
 * | Value                                       | Description                                                                                      |
 * | ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
 * | `'Dismissed'`                               | User clicked on the `X` button to dismiss the notification.                                      |
 * | `'OpenApplicationInStore'`                  | User clicked on a notification that opens the recommended app's page in the Overwolf store.      |
 * | `'DirectInstallApplication'`                | User clicked on a notification that installs the recommended app directly.                       |
 * | `'IgnoredByLaunchingGame'`                  | Notification closed due to launching another game while the notification is displayed.           |
 * | `'Timeout'`                                 | Notification automatically closed after no user action was registered.                           |
 * | `'TurnOffNotificationsRequested'`           | User clicked on `Turn off notifications` from the cogwheel icon.                                 |
 * | `'NotificationSettingsOpened'`              | User clicked on `Notification settings` from the cogwheel icon.                                  |
 * | `'OpenExternalUrl'`                       | User clicked on a notification that opens an external URL (e.g., newsletter site).               |
 * | `'DownloadExternalApp'`                     | User clicked on a notification that downloads an external app.                                   |
 * | `'CancelDownloadExternalApp'`               | User clicked on the `Cancel` button while the external app was downloading.                      |
 * | `'CloseClickedWhileDownloadingExternalApp'` | User clicked on the `X` button while the external app was downloading.                           |
 * | `'ForceClosed'`                             | Developer programmatically closed the notification using the `closeNotificationWindow()` method. |
 *
 * @example
 * crnApi.on('notification-action', (action: CRNActionType) => {
 *   if (action === 'Dismissed') {
 *     // Count the dismissal for internal analytics
 *   }
 * });
 * 
 */
export type CRNActionType =
  /**
   * User clicked on the `X` button to dismiss the notification.
   */
  | 'Dismissed'
  /**
   * User clicked on a notification that opens the recommended app's page in the Overwolf store.
   */
  | 'OpenApplicationInStore'
  /**
   * User clicked on a notification that installs the recommended app directly.
   */
  | 'DirectInstallApplication'
  /**
   * Notification closed due to launching another game while the notification is displayed.
   */
  | 'IgnoredByLaunchingGame'
  /**
   * Notification automatically closed after no user action was registered.
   */
  | 'Timeout'
  /**
   * User clicked on `Turn off notifications` from the cogwheel icon.
   */
  | 'TurnOffNotificationsRequested'
  /**
   * User clicked on `Notification settings` from the cogwheel icon.
   */
  | 'NotificationSettingsOpened'
  /**
   * User clicked on a notification that opens an external URL (e.g., newsletter site).
   */
  | 'OpenExternalUrl'
  /**
   * User clicked on a notification that downloads an external app.
   */
  | 'DownloadExternalApp'
  /**
   * User clicked on the `Cancel` button while the external app was downloading.
   */
  | 'CancelDownloadExternalApp'
  /**
   * User clicked on the `X` button while the external app was downloading.
   */
  | 'CloseClickedWhileDownloadingExternalApp'
  /**
   * Developer programmatically closed the notification using the `closeNotificationWindow()` method.
   */
  | 'ForceClosed';



/**
 * Interface for interacting with the Overwolf *Content Recommendation Notification* (CRN) system.
 *
 * Provides methods to query notification state, control visibility,
 * and respond to notification events.
 *
 * Extends `EventEmitter`, so `once`, `off` and `removeListener` are also available.
 */
export interface IOverwolfCRNApi extends EventEmitter {
  /**
   * Returns Notification visible status.
   * `true` if the notification is currently visible, `false` if not.
   */
  isNotificationVisible(): Promise<boolean>;

  /**
   * Returns Notification settings status.
   * `true` if notifications are allowed, `false` if not.
   */
  getNotificationStatus(): Promise<boolean>;

  /**
   * Closes the notification.
   */
  closeNotificationWindow(): void;

  /**
   * Enable or disable notifications.
   * @param enable - `true` to enable notifications, `false` to disable.
   * @returns A promise that resolves once the setting has been applied.
   */
  allowNotifications(enable: boolean): Promise<void>;

  /**
   * Fires before a notification is shown. Typically used to abort a notification (e.g., inappropriate timing).
   * @param eventName - `'before-notification'`
   * @param listener - Called synchronously before the notification is shown.
   * Call `event.abort()` inside the listener to prevent the notification from showing.
   * The second `args` parameter is always `undefined`; it is kept only so existing two-parameter listeners still compile.
   */
  on(
    eventName: 'before-notification',
    listener: (event: ICRNEvent, args?: undefined) => void
  ): this;

  /**
   * Fires when a notification action is triggered.
   * @param eventName - `'notification-action'`
   * @param listener - Receives the {@link CRNActionType} describing what happened to the notification.
   */
  on(
    eventName: 'notification-action',
    listener: (action: CRNActionType) => void
  ): this;
}
