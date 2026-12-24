{
  description = "Lex — Android reading companion for language learners (Expo / React Native)";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs {
        inherit system;
        config = {
          allowUnfree = true;
          android_sdk.accept_license = true;
        };
      };

      # Versions must track node_modules/react-native/gradle/libs.versions.toml
      buildToolsVersion = "37.0.0";
      ndkVersion = "27.1.12297006";
      cmakeVersion = "3.22.1";
      emulatorApi = "36";

      android = pkgs.androidenv.composeAndroidPackages {
        platformVersions = [
          "37"
          "36"
        ];
        buildToolsVersions = [
          buildToolsVersion
          "36.0.0" # expo modules still compile against 36
        ];
        includeNDK = true;
        ndkVersions = [ ndkVersion ];
        cmakeVersions = [ cmakeVersion ];
        includeEmulator = true;
        includeSystemImages = true;
        systemImageTypes = [ "google_apis" ];
        abiVersions = [ "x86_64" ];
        includeSources = false;
      };
      sdk = "${android.androidsdk}/libexec/android-sdk";
    in
    {
      devShells.${system}.default = pkgs.mkShell {
        packages = [
          pkgs.nodejs_24
          pkgs.jdk17
          android.androidsdk
          pkgs.sqlite
          pkgs.awscli2
          pkgs.versitygw
        ];

        ANDROID_HOME = sdk;
        ANDROID_SDK_ROOT = sdk;
        ANDROID_NDK_ROOT = "${sdk}/ndk/${ndkVersion}";
        JAVA_HOME = pkgs.jdk17.home;
        # Gradle downloads a dynamically linked aapt2 that cannot run on NixOS; use the SDK's.
        GRADLE_OPTS = "-Dorg.gradle.project.android.aapt2FromMavenOverride=${sdk}/build-tools/${buildToolsVersion}/aapt2";
        LEX_EMULATOR_API = emulatorApi;

        shellHook = ''
          export ANDROID_USER_HOME="$PWD/.android"
          export ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd"
          export PATH="$PWD/node_modules/.bin:$PWD/scripts:$PATH"
        '';
      };
    };
}
