import {SabrStream} from 'googlevideo/sabr-stream';
import {Logger, buildSabrFormat} from 'googlevideo/utils';
import {
  MP4, Input, BlobSource, EncodedPacketSink, Output, StreamTarget, Mp4OutputFormat,
  EncodedVideoPacketSource, EncodedAudioPacketSource
} from 'mediabunny';

Logger.getInstance().setLogLevels();
globalThis.MimiMediaTools = Object.freeze({
  SabrStream, buildSabrFormat, MP4, Input, BlobSource, EncodedPacketSink, Output, StreamTarget,
  Mp4OutputFormat, EncodedVideoPacketSource, EncodedAudioPacketSource
});
