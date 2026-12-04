import { registerRootComponent } from 'expo';
import Constants from 'expo-constants';
import React, { useEffect, useState } from 'react';
import { AppState, Button, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';

const host = Constants.expoConfig?.hostUri;
const preview = host ? 'http://' + host + '/daymark-preview/' : '';

function Preview() {
  const [revision, setRevision] = useState(null);
  const [loaded, setLoaded] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!preview) return;
    let active = true;
    let pending = false;
    async function check() {
      if (pending || AppState.currentState === 'background') return;
      pending = true;
      try {
        const response = await fetch(preview + 'revision.json');
        if (!response.ok) throw new Error('Preview unavailable');
        const data = await response.json();
        if (active && typeof data.revision === 'string') {
          setRevision(data.revision);
          setLoaded(value => value ?? data.revision);
          setError('');
        }
      } catch {
        if (active) setError('Looking for the preview. Check that the laptop and this device share Wi-Fi.');
      } finally { pending = false; }
    }
    check();
    const timer = setInterval(check, 2500);
    return () => { active = false; clearInterval(timer); };
  }, []);
  return <SafeAreaProvider><SafeAreaView style={{ flex: 1 }}>
    {loaded && revision !== loaded && <Button title="Load updated Daymark" onPress={() => setLoaded(revision)} />}
    {loaded ? <WebView key={loaded} source={{ uri: preview }} style={{ flex: 1 }}
      originWhitelist={[new URL(preview).origin]} cacheEnabled={false} />
      : <View style={{ padding: 24 }}><Text>{!host ? 'Open the LAN QR code from the Daymark preview terminal.' :
        error || 'Opening Daymark…'}</Text></View>}
  </SafeAreaView></SafeAreaProvider>;
}
registerRootComponent(Preview);
