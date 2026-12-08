<?php

namespace Tests\Feature;

use App\Models\Personalization;
use App\Support\OrderPrintFiles;
use App\Support\StripePayments;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\File;
use Tests\Support\FakeStripePayments;
use Tests\TestCase;

class PersonalizationPrintFilesTest extends TestCase
{
    use RefreshDatabase;

    /** Files and folders written under public/ by a test, removed afterwards. */
    private array $cleanup = [];

    protected function tearDown(): void
    {
        $cleanup = $this->cleanup;

        // After the app is gone, so nothing still holds the files.
        parent::tearDown();

        $files = new Filesystem;
        foreach ($cleanup as $path) {
            is_dir($path) ? $files->deleteDirectory($path) : $files->delete($path);
        }
    }

    private function personalization(array $attributes = []): Personalization
    {
        $preview = 'uploads/personalizer/order/test-preview-' . uniqid() . '.png';
        File::ensureDirectoryExists(public_path(dirname($preview)));
        File::put(public_path($preview), UploadedFile::fake()->image('preview.png', 40, 40)->getContent());
        $this->cleanup[] = public_path($preview);

        return Personalization::query()->create([
            'title' => 'Customized Product Design',
            'image_path' => $preview,
            'front_image_path' => $preview,
            'order_status' => 'pending',
            'meta' => [
                'image_layers' => [[
                    'view' => 'front',
                    'name' => 'logo.png',
                    'width_in' => 4,
                    'height_in' => 3,
                    'rotate_deg' => 0,
                    'position_left_percent' => 10,
                    'position_top_percent' => 5,
                ]],
            ],
            ...$attributes,
        ]);
    }

    /**
     * A real PNG file to upload. (A fake upload keeps its temporary file open, and on Windows the
     * moved file then can't be cleaned up.)
     */
    private function imageUpload(int $width, int $height): UploadedFile
    {
        $path = sys_get_temp_dir() . '/print-files-test-' . uniqid() . '.png';
        $image = imagecreatetruecolor($width, $height);
        imagefill($image, 0, 0, imagecolorallocate($image, 30, 120, 220));
        imagepng($image, $path);
        imagedestroy($image);
        $this->cleanup[] = $path;

        return new UploadedFile($path, 'logo.png', 'image/png', null, true);
    }

    private function uploadArtwork(Personalization $personalization, UploadedFile $file, string $name = 'logo.png')
    {
        $response = $this->post("/api/personalizations/{$personalization->id}/artwork", ['file' => $file, 'name' => $name], ['Accept' => 'application/json']);

        $directory = $personalization->fresh()->meta['artwork_dir'] ?? null;
        if ($directory) {
            $this->cleanup[] = public_path($directory);
        }

        return $response;
    }

    public function test_original_image_is_kept_exactly_as_uploaded(): void
    {
        $personalization = $this->personalization();
        $file = $this->imageUpload(2000, 1500);
        $bytes = $file->getContent();

        $this->uploadArtwork($personalization, $file)
            ->assertCreated()
            ->assertJsonPath('data.name', 'logo.png')
            ->assertJsonPath('data.width', 2000)
            ->assertJsonPath('data.height', 1500);

        $artwork = $personalization->fresh()->meta['artwork'];
        $this->assertCount(1, $artwork);
        $this->assertMatchesRegularExpression('#^uploads/personalizer/artwork/[a-z0-9]{32}/01-logo\.png$#', $artwork[0]['path']);
        $this->assertSame($bytes, File::get(public_path($artwork[0]['path'])));
    }

    public function test_only_raster_images_are_accepted_and_only_before_ordering(): void
    {
        $personalization = $this->personalization();
        $svg = UploadedFile::fake()->createWithContent('logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

        $this->uploadArtwork($personalization, $svg, 'logo.svg')
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['file']);

        $personalization->update(['order_status' => 'confirmed']);
        $this->uploadArtwork($personalization, $this->imageUpload(10, 10))
            ->assertStatus(409);
    }

    public function test_paying_for_an_order_makes_a_folder_with_the_print_files(): void
    {
        $stripe = new FakeStripePayments();
        $this->app->instance(StripePayments::class, $stripe);
        $personalization = $this->personalization();
        $file = $this->imageUpload(2000, 1500);
        $bytes = $file->getContent();
        $this->uploadArtwork($personalization, $file)->assertCreated();

        $response = $this->postJson('/api/orders', [
            'first_name' => 'Jamie',
            'last_name' => 'Doe',
            'email' => 'jamie@example.com',
            'country' => 'Canada',
            'street_address' => '1 King St',
            'state' => 'ON',
            'city' => 'Toronto',
            'zip' => 'M5H 1A1',
            'phone' => '555-0100',
            'items' => [
                [
                    'product_id' => 12,
                    'name' => 'Regular T-shirt',
                    'color' => 'Bright White',
                    'size' => 'M',
                    'design' => ['title' => 'Custom design', 'unit_price' => 15, 'personalization_id' => $personalization->id],
                    'price' => 30,
                    'quantity' => 2,
                ],
                ['name' => 'Cap', 'price' => 10, 'quantity' => 1],
            ],
        ])->assertCreated();

        $orderNumber = $response->json('data.order_number');
        $folder = OrderPrintFiles::DIRECTORY . "/{$orderNumber}/1-regular-t-shirt";
        $this->cleanup[] = public_path(OrderPrintFiles::DIRECTORY . "/{$orderNumber}");

        // Made once it's paid for, not before.
        $this->assertDirectoryDoesNotExist(public_path($folder));
        $intentId = 'pi_fake_' . $response->json('data.id');
        $stripe->succeed($intentId);
        $response = $this->postJson("/api/orders/{$orderNumber}/payment", ['payment_intent_id' => $intentId])->assertOk();

        $response->assertJsonPath('data.items.0.design.folder', $folder)
            ->assertJsonPath('data.items.0.design.files.0.name', 'original-01-logo.png')
            ->assertJsonPath('data.items.0.design.files.0.width', 2000)
            ->assertJsonPath('data.items.0.design.files.1.name', 'preview-front.png')
            ->assertJsonPath('data.items.0.design.files.2.name', 'details.txt')
            ->assertJsonPath('data.items.1.design', null);

        // The original is copied byte for byte: full resolution, as uploaded.
        $this->assertSame($bytes, File::get(public_path("$folder/original-01-logo.png")));
        $this->assertFileExists(public_path("$folder/preview-front.png"));

        $details = File::get(public_path("$folder/details.txt"));
        $this->assertStringContainsString("Order {$orderNumber}, line 1", $details);
        $this->assertStringContainsString('Quantity: 2', $details);
        $this->assertStringContainsString('original-01-logo.png  (logo.png) - 2000 x 1500 px', $details);
        $this->assertStringContainsString('Front: logo.png, prints 4.00 x 3.00 in, about 500 DPI', $details);
    }
}
