import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const pkgDir = path.join(root, 'android', 'app', 'src', 'main', 'java', 'com', 'gavosta', 'streambridge');
const mainActivityPath = path.join(pkgDir, 'MainActivity.java');
const pluginSource = path.join(root, 'android-native', 'MediaVolumePlugin.java');
const pluginDest = path.join(pkgDir, 'MediaVolumePlugin.java');

if (!fs.existsSync(pkgDir)) {
  console.log('Android package directory not found, skipping native MediaVolume setup.');
  process.exit(0);
}

if (fs.existsSync(pluginSource)) {
  fs.copyFileSync(pluginSource, pluginDest);
  console.log('Copied MediaVolumePlugin.java into Android project.');
}

if (fs.existsSync(mainActivityPath)) {
  let content = fs.readFileSync(mainActivityPath, 'utf8');

  if (!content.includes('import android.os.Bundle;')) {
    content = content.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.os.Bundle;\nimport com.getcapacitor.BridgeActivity;'
    );
  }

  if (!content.includes('registerPlugin(MediaVolumePlugin.class);')) {
    if (content.includes('super.onCreate(savedInstanceState);')) {
      content = content.replace(
        'super.onCreate(savedInstanceState);',
        'registerPlugin(MediaVolumePlugin.class);\n    super.onCreate(savedInstanceState);'
      );
    } else {
      content = content.replace(
        'public class MainActivity extends BridgeActivity {',
        'public class MainActivity extends BridgeActivity {\n  @Override\n  public void onCreate(Bundle savedInstanceState) {\n    registerPlugin(MediaVolumePlugin.class);\n    super.onCreate(savedInstanceState);\n  }'
      );
    }
  }

  fs.writeFileSync(mainActivityPath, content, 'utf8');
  console.log('Patched MainActivity.java with MediaVolumePlugin registration.');
}
