const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// time-chime release signing';

/**
 * Signs local release builds with an upload key kept outside the repository.
 * Point TIMECHIME_KEY_PROPERTIES at a key.properties file containing
 * storeFile, storePassword, keyAlias and keyPassword.
 * Without it, release builds fall back to the debug key (not accepted by Play).
 */
module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let gradle = cfg.modResults.contents;
    if (gradle.includes(MARKER)) return cfg;

    const releaseSigning = /(buildTypes\s*\{[\s\S]*?\brelease\s*\{[\s\S]*?signingConfig\s*=?\s*)signingConfigs\.debug/;
    if (!/signingConfigs\s*\{/.test(gradle) || !releaseSigning.test(gradle)) {
      throw new Error('withReleaseSigning: unexpected app/build.gradle layout');
    }

    gradle = gradle.replace(
      releaseSigning,
      '$1(uploadKeyProperties ? signingConfigs.release : signingConfigs.debug)'
    );
    gradle = gradle.replace(
      /signingConfigs\s*\{/,
      `signingConfigs {
        if (uploadKeyProperties) {
            release {
                storeFile file(uploadKeyProperties['storeFile'])
                storePassword uploadKeyProperties['storePassword']
                keyAlias uploadKeyProperties['keyAlias']
                keyPassword uploadKeyProperties['keyPassword']
            }
        }`
    );
    gradle = gradle.replace(
      /^android\s*\{/m,
      `${MARKER}
def uploadKeyPath = System.getenv('TIMECHIME_KEY_PROPERTIES')
def uploadKeyProperties = null
if (uploadKeyPath) {
    uploadKeyProperties = new Properties()
    file(uploadKeyPath).withInputStream { uploadKeyProperties.load(it) }
}

android {`
    );
    cfg.modResults.contents = gradle;
    return cfg;
  });
};
