package main

import (
	"bufio"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"os"
	"time"

	"tinygo.org/x/bluetooth"
)

const (
	DeviceAddress  = "deb106e0-4c50-6154-8b60-51c786e30c99"
	ServiceUUID    = "e7810a71-73ae-499d-8c15-faa9aef0c3f2"
	CharUUID       = "bef8d6c9-9c21-4c9e-b632-bd58c1009f9f"
	ChunkSize      = 100
	ChunkDelay     = 50 * time.Millisecond
	ScanTimeout    = 10 * time.Second
	ConnectTimeout = 5 * time.Second
	MaxRetries     = 3
	SocketPath     = "/tmp/bleprint.sock"
)

var (
	adapter   *bluetooth.Adapter
	device    bluetooth.Device
	writeChar *bluetooth.DeviceCharacteristic
	connected bool
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "daemon" {
		runDaemon()
		return
	}

	// Client mode: send stdin to daemon via unix socket
	runClient()
}

func runClient() {
	data, err := io.ReadAll(os.Stdin)
	if err != nil {
		fmt.Fprintf(os.Stderr, "read stdin: %v\n", err)
		os.Exit(1)
	}
	if len(data) == 0 {
		fmt.Fprintf(os.Stderr, "no data on stdin\n")
		os.Exit(1)
	}

	conn, err := net.Dial("unix", SocketPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "connect to daemon: %v (is bleprint daemon running?)\n", err)
		os.Exit(1)
	}
	defer conn.Close()

	// Send length-prefixed message
	lenBuf := make([]byte, 4)
	binary.BigEndian.PutUint32(lenBuf, uint32(len(data)))
	conn.Write(lenBuf)
	conn.Write(data)

	// Read response
	reader := bufio.NewReader(conn)
	line, err := reader.ReadString('\n')
	if err != nil {
		fmt.Fprintf(os.Stderr, "read response: %v\n", err)
		os.Exit(1)
	}

	if line == "OK\n" {
		fmt.Fprintf(os.Stderr, "done\n")
	} else {
		fmt.Fprintf(os.Stderr, "%s", line)
		os.Exit(1)
	}
}

func runDaemon() {
	fmt.Println("bleprint daemon starting...")

	adapter = bluetooth.DefaultAdapter
	if err := adapter.Enable(); err != nil {
		fmt.Fprintf(os.Stderr, "enable bluetooth: %v\n", err)
		os.Exit(1)
	}

	// Connect on startup
	if err := ensureConnected(); err != nil {
		fmt.Fprintf(os.Stderr, "initial connect failed: %v (will retry on first print)\n", err)
	}

	// Clean up old socket
	os.Remove(SocketPath)
	listener, err := net.Listen("unix", SocketPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "listen: %v\n", err)
		os.Exit(1)
	}
	defer os.Remove(SocketPath)
	defer listener.Close()

	fmt.Printf("listening on %s\n", SocketPath)

	for {
		conn, err := listener.Accept()
		if err != nil {
			fmt.Fprintf(os.Stderr, "accept: %v\n", err)
			continue
		}
		go handleClient(conn)
	}
}

func handleClient(conn net.Conn) {
	defer conn.Close()

	// Read length-prefixed message
	lenBuf := make([]byte, 4)
	if _, err := io.ReadFull(conn, lenBuf); err != nil {
		fmt.Fprintf(conn, "ERR read length: %v\n", err)
		return
	}
	msgLen := binary.BigEndian.Uint32(lenBuf)
	if msgLen > 1024*1024 {
		fmt.Fprintf(conn, "ERR message too large: %d\n", msgLen)
		return
	}

	data := make([]byte, msgLen)
	if _, err := io.ReadFull(conn, data); err != nil {
		fmt.Fprintf(conn, "ERR read data: %v\n", err)
		return
	}

	fmt.Printf("received %d bytes to print\n", len(data))

	if err := ensureConnected(); err != nil {
		fmt.Fprintf(conn, "ERR connect: %v\n", err)
		return
	}

	if err := writeData(data); err != nil {
		// Mark as disconnected so next attempt reconnects
		connected = false
		fmt.Fprintf(conn, "ERR write: %v\n", err)
		return
	}

	fmt.Fprintf(conn, "OK\n")
	fmt.Println("print complete")
}

func ensureConnected() error {
	if connected && writeChar != nil {
		return nil
	}

	for attempt := 1; attempt <= MaxRetries; attempt++ {
		fmt.Printf("connect attempt %d/%d: scanning...\n", attempt, MaxRetries)

		result, err := scanForDevice()
		if err != nil {
			fmt.Printf("scan failed: %v\n", err)
			if attempt < MaxRetries {
				time.Sleep(time.Duration(attempt) * time.Second)
				continue
			}
			return err
		}

		fmt.Println("found, connecting...")
		device, err = adapter.Connect(result.Address, bluetooth.ConnectionParams{
			Timeout: bluetooth.NewDuration(ConnectTimeout),
		})
		if err != nil {
			fmt.Printf("connect failed: %v\n", err)
			if attempt < MaxRetries {
				time.Sleep(time.Duration(attempt*2) * time.Second)
				continue
			}
			return err
		}

		// Discover characteristic
		char, err := discoverChar()
		if err != nil {
			device.Disconnect()
			return err
		}

		writeChar = char
		connected = true
		fmt.Println("connected and ready")
		return nil
	}

	return fmt.Errorf("failed after %d attempts", MaxRetries)
}

func discoverChar() (*bluetooth.DeviceCharacteristic, error) {
	srvcs, err := device.DiscoverServices(nil)
	if err != nil {
		return nil, fmt.Errorf("discover services: %w", err)
	}

	for _, srvc := range srvcs {
		if srvc.UUID().String() != ServiceUUID {
			continue
		}
		chars, err := srvc.DiscoverCharacteristics(nil)
		if err != nil {
			return nil, fmt.Errorf("discover chars: %w", err)
		}
		for i, char := range chars {
			if char.UUID().String() == CharUUID {
				return &chars[i], nil
			}
		}
	}

	return nil, fmt.Errorf("characteristic %s not found", CharUUID)
}

func writeData(data []byte) error {
	total := len(data)
	chunks := (total + ChunkSize - 1) / ChunkSize
	for i := 0; i < chunks; i++ {
		offset := i * ChunkSize
		end := offset + ChunkSize
		if end > total {
			end = total
		}
		_, err := writeChar.Write(data[offset:end])
		if err != nil {
			return fmt.Errorf("write chunk %d/%d: %w", i+1, chunks, err)
		}
		if i < chunks-1 {
			time.Sleep(ChunkDelay)
		}
	}
	return nil
}

func scanForDevice() (bluetooth.ScanResult, error) {
	ch := make(chan bluetooth.ScanResult, 1)
	go func() {
		adapter.Scan(func(a *bluetooth.Adapter, r bluetooth.ScanResult) {
			if r.Address.String() == DeviceAddress {
				a.StopScan()
				ch <- r
			}
		})
	}()

	select {
	case result := <-ch:
		return result, nil
	case <-time.After(ScanTimeout):
		adapter.StopScan()
		return bluetooth.ScanResult{}, fmt.Errorf("scan timeout")
	}
}
